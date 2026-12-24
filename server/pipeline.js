import { randomUUID } from 'node:crypto';
import { rmSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { join } from 'node:path';
import { Worker } from 'node:worker_threads';
import { GENRES as catalogGenres, findArtist, findGenre } from './catalog.js';
import { buildProfiles, classify, cleanTitle, findBpm, findDate, findKey } from './classify.js';
import { ORIG, PREV, all, get, run, tx } from './db.js';

/* ---------- live updates ---------- */
const listeners = new Map();
export function listen(userId, res) {
  if (!listeners.has(userId)) listeners.set(userId, new Set());
  listeners.get(userId).add(res);
  return () => { const s = listeners.get(userId); s?.delete(res); if (!s?.size) listeners.delete(userId); };
}
export const emit = (userId, msg) => { for (const r of listeners.get(userId) || []) r.write(`data: ${JSON.stringify(msg)}\n\n`); };

/* ---------- labels ---------- */
export const SLOTS = 8;
export function ensureLabel(userId, kind, name, extra = {}) {
  const clean = String(name).trim().slice(0, 40);
  const canon = (kind === 'artist' ? findArtist(clean) : findGenre(clean))?.name || clean;
  const found = get('SELECT * FROM labels WHERE user_id=? AND kind=? AND name=?', userId, kind, canon);
  if (found) return found;
  // Colours stay with a label for life. Past eight, labels share a neutral.
  const used = new Set(all('SELECT slot FROM labels WHERE user_id=? AND kind=? AND slot IS NOT NULL', userId, kind).map((r) => r.slot));
  let slot = null; for (let i = 1; i <= SLOTS; i++) if (!used.has(i)) { slot = i; break; }
  const id = randomUUID();
  run('INSERT INTO labels(id,user_id,kind,name,slot,active,base) VALUES(?,?,?,?,?,?,?)', id, userId, kind, canon, slot, extra.active ? 1 : 0, extra.base || null);
  return get('SELECT * FROM labels WHERE id=?', id);
}

/* ---------- classification ---------- */
const parse = (b) => ({ ...b, features: b.features && JSON.parse(b.features), tags: b.tags ? JSON.parse(b.tags) : {} });

function context(userId) {
  const labels = all('SELECT * FROM labels WHERE user_id=?', userId);
  const taught = all("SELECT artist_id,artist_source,genre_id,genre_source,bpm,features FROM beats WHERE user_id=? AND deleted_at IS NULL AND features IS NOT NULL", userId)
    .map((b) => ({ ...b, features: JSON.parse(b.features) }));
  const artistProfiles = buildProfiles('artist', labels, taught);
  // Before any genre is chosen, listen for every genre in the catalogue.
  const known = new Set(labels.filter((l) => l.kind === 'genre').map((l) => l.name));
  const genreProfiles = buildProfiles('genre', labels, taught);
  if (!labels.some((l) => l.kind === 'genre' && l.active)) for (const g of catalogGenres) if (!known.has(g.name)) genreProfiles.set(g.name, g.profile);
  return { labels, artistProfiles, genreProfiles };
}

function applyClassification(userId, beat, ctx) {
  const r = classify(beat, ctx);
  for (const kind of ['artist', 'genre']) {
    if (beat[`${kind}_source`] === 'manual') continue;
    const v = r[kind];
    const id = v ? ensureLabel(userId, kind, v.name).id : null;
    run(`UPDATE beats SET ${kind}_id=?, ${kind}_source=?, ${kind}_conf=?, ${kind}_why=?, ${kind}_scores=? WHERE id=?`,
      id, v?.source || null, v?.conf ?? null, v?.why || null, v?.scores ? JSON.stringify(v.scores) : null, beat.id);
  }
  return r;
}

export function reclassify(userId) {
  tx(() => {
    // Two passes: the first files everything with a written name, the second listens using what those taught.
    for (let pass = 0; pass < 2; pass++) {
      const ctx = context(userId);
      for (const b of all("SELECT * FROM beats WHERE user_id=? AND status='ready' AND deleted_at IS NULL", userId)) {
        if (b.artist_source === 'manual' && b.genre_source === 'manual') continue;
        applyClassification(userId, parse(b), ctx);
      }
    }
    // Labels the app added that no beat uses any more just clutter the sidebar.
    run(`DELETE FROM labels WHERE user_id=? AND active=0 AND id NOT IN (SELECT artist_id FROM beats WHERE artist_id IS NOT NULL) AND id NOT IN (SELECT genre_id FROM beats WHERE genre_id IS NOT NULL)`, userId);
  });
  emit(userId, { type: 'refresh' });
}

/* ---------- queue ---------- */
const LIMIT = +process.env.WORKERS || Math.max(1, Math.min(4, availableParallelism() - 1));
const queue = []; let active = 0;
const pending = new Map(); // user -> beats still in flight

export function enqueue(id, userId) { queue.push({ id, userId }); pending.set(userId, (pending.get(userId) || 0) + 1); pump(); }

function analyseInWorker(input, preview) {
  return new Promise((resolve, reject) => {
    const w = new Worker(new URL('./analyze.js', import.meta.url), { workerData: { input, preview } });
    w.once('message', (m) => (m.ok ? resolve(m.ok) : reject(new Error(m.error))));
    w.once('error', reject);
    w.once('exit', (c) => c && reject(new Error('Analysis stopped unexpectedly')));
  });
}

function pump() {
  while (active < LIMIT && queue.length) {
    const job = queue.shift(); active++;
    process1(job).catch((e) => console.error('job failed', e)).finally(() => {
      active--;
      const left = pending.get(job.userId) - 1;
      if (left) pending.set(job.userId, left); else { pending.delete(job.userId); reclassify(job.userId); }
      pump();
    });
  }
}

async function process1({ id, userId }) {
  const b = get('SELECT * FROM beats WHERE id=?', id);
  if (!b) return;
  run("UPDATE beats SET status='analyzing' WHERE id=?", id);
  try {
    const r = await analyseInWorker(join(ORIG, `${id}.${b.ext}`), join(PREV, `${id}.mp3`));
    const { date, source } = findDate(b.rel_path, r.tags, b.mtime);
    const bpm = findBpm(b.filename, r.tags) || r.bpm, key = findKey(b.filename, r.tags) || r.key;
    r.features.minor = findKey(b.filename, r.tags) ? (key.endsWith('minor') ? 0.9 : 0.1) : r.features.minor;
    if (!get('SELECT 1 FROM beats WHERE id=?', id)) return;
    run("UPDATE beats SET status='ready', error=NULL, duration=?, bpm=?, key=?, peaks=?, features=?, tags=?, date=?, date_source=? WHERE id=?",
      r.duration, bpm, key, JSON.stringify(r.peaks), JSON.stringify(r.features), JSON.stringify(r.tags), date, source, id);
    const c = applyClassification(userId, parse(get('SELECT * FROM beats WHERE id=?', id)), context(userId));
    const said = ['name', 'folder'].includes(c.artist?.source) ? [c.artist.name, ...(findArtist(c.artist.name)?.aliases || []), ...(c.artist.also || [])] : [];
    run('UPDATE beats SET title=? WHERE id=? AND title_edited=0', cleanTitle(b.filename, said), id);
  } catch (e) {
    rmSync(join(PREV, `${id}.mp3`), { force: true });
    run("UPDATE beats SET status='error', error=? WHERE id=?", e.message, id);
  }
  emit(userId, { type: 'beat', id });
}

export function resume() {
  for (const b of all("SELECT id,user_id FROM beats WHERE status IN ('queued','analyzing') AND deleted_at IS NULL")) enqueue(b.id, b.user_id);
}
function destroyBeat(b) {
  run('DELETE FROM beats WHERE id=?', b.id);
  rmSync(join(ORIG, `${b.id}.${b.ext}`), { force: true }); rmSync(join(PREV, `${b.id}.mp3`), { force: true });
}
export function purgeTrash(age = 30 * 864e5) {
  for (const b of all('SELECT id,ext FROM beats WHERE deleted_at IS NOT NULL AND deleted_at < ?', Date.now() - age)) destroyBeat(b);
}
