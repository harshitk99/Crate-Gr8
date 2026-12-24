import { createHash, randomBytes, randomUUID, scrypt, timingSafeEqual } from 'node:crypto';
import { createWriteStream, existsSync, readFileSync, renameSync, rmSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import archiver from 'archiver';
import express from 'express';
import { ARTISTS, GENRES, STARTER_ARTISTS } from './catalog.js';
import { REVIEW_BELOW } from './classify.js';
import { ORIG, PREV, TMP, all, get, run, tx } from './db.js';
import { emit, enqueue, ensureLabel, listen, purgeTrash, reclassify, resume } from './pipeline.js';

const DIST = join(dirname(fileURLToPath(import.meta.url)), '..', 'dist');
const AUDIO = new Set(['mp3', 'wav', 'aif', 'aiff', 'flac', 'm4a', 'ogg']);
const MAX = (+process.env.MAX_FILE_MB || 500) * 1024 * 1024;
const DAY = 864e5;
const app = express();
app.disable('x-powered-by');
app.set('trust proxy', process.env.TRUST_PROXY ? +process.env.TRUST_PROXY : 'loopback');
app.use((_q, res, next) => {
  res.set({ 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'same-origin', 'X-Frame-Options': 'DENY',
    'Content-Security-Policy': "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; media-src 'self' blob:; base-uri 'none'; form-action 'self'; frame-ancestors 'none'" });
  next();
});
app.use('/api', express.json({ limit: '4mb' }));

const bad = (status, message) => Object.assign(new Error(message), { status });
const str = (v, max = 200) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const ids = (v) => { if (!Array.isArray(v) || !v.length || v.length > 5000 || !v.every((x) => typeof x === 'string')) throw bad(400, 'Choose at least one beat.'); return [...new Set(v)]; };

/* ---------- accounts ---------- */
const kdf = promisify(scrypt);
export async function hashPass(p) { const salt = randomBytes(16); return `${salt.toString('hex')}:${(await kdf(p, salt, 64)).toString('hex')}`; }
async function checkPass(p, stored) { const [s, h] = stored.split(':'); return timingSafeEqual(Buffer.from(h, 'hex'), await kdf(p, Buffer.from(s, 'hex'), 64)); }
const sha = (s) => createHash('sha256').update(s).digest('hex');
const cookies = (req) => Object.fromEntries((req.headers.cookie || '').split(';').map((c) => c.trim().split('=')).filter((x) => x.length === 2));
const userOf = (req) => { const t = cookies(req).crate; return t ? get('SELECT u.* FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token=? AND s.expires>?', sha(t), Date.now()) : null; };
const auth = (req, _res, next) => { req.user = userOf(req); next(req.user ? undefined : bad(401, 'Please sign in.')); };
function signIn(req, res, id) {
  const token = randomBytes(32).toString('hex');
  run('INSERT INTO sessions VALUES(?,?,?)', sha(token), id, Date.now() + 60 * DAY);
  res.cookie('crate', token, { httpOnly: true, sameSite: 'lax', secure: req.secure, maxAge: 60 * DAY, path: '/' });
}
const tries = new Map();
const throttle = (n, ms) => (req, _res, next) => {
  const k = `${req.path}|${req.ip}`, now = Date.now(), t = (tries.get(k) || []).filter((x) => x > now - ms);
  t.push(now); tries.set(k, t); next(t.length > n ? bad(429, 'Too many attempts. Wait a few minutes and try again.') : undefined);
};
const me = (u) => ({ id: u.id, email: u.email, name: u.name, contact: u.contact, onboarded: !!u.onboarded });

app.get('/api/config', (_q, res) => res.json({ signup: process.env.ALLOW_SIGNUP !== 'false' || !get('SELECT 1 FROM users'), publicUrl: process.env.PUBLIC_URL?.replace(/\/$/, '') || null }));
app.post('/api/signup', throttle(20, 6e5), async (req, res) => {
  if (process.env.ALLOW_SIGNUP === 'false' && get('SELECT 1 FROM users')) throw bad(403, 'New accounts are turned off on this server.');
  const email = str(req.body?.email).toLowerCase(), name = str(req.body?.name, 60), pass = String(req.body?.password || '');
  if (!name) throw bad(400, 'Add your producer name.');
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw bad(400, 'That email doesn’t look right.');
  if (pass.length < 8 || pass.length > 200) throw bad(400, 'Use a password of at least 8 characters.');
  const hash = await hashPass(pass);
  if (get('SELECT 1 FROM users WHERE email=?', email)) throw bad(409, 'There’s already an account with that email. Sign in instead.');
  const id = randomUUID();
  run('INSERT INTO users(id,email,name,pass,created_at) VALUES(?,?,?,?,?)', id, email, name, hash, Date.now());
  signIn(req, res, id); res.json(me(get('SELECT * FROM users WHERE id=?', id)));
});
const DUMMY = await hashPass('not a real password');
app.post('/api/login', throttle(20, 6e5), async (req, res) => {
  const u = get('SELECT * FROM users WHERE email=?', str(req.body?.email).toLowerCase());
  const ok = await checkPass(String(req.body?.password || '').slice(0, 200), u?.pass || DUMMY);
  if (!u || !ok) throw bad(401, 'That email and password don’t match.');
  signIn(req, res, u.id); res.json(me(u));
});
app.post('/api/logout', (req, res) => { const t = cookies(req).crate; if (t) run('DELETE FROM sessions WHERE token=?', sha(t)); res.clearCookie('crate', { path: '/' }); res.json({}); });
app.get('/api/me', auth, (req, res) => res.json(me(req.user)));
app.patch('/api/me', auth, (req, res) => {
  const name = str(req.body?.name, 60) || req.user.name, contact = req.body?.contact === undefined ? req.user.contact : str(req.body.contact, 200);
  run('UPDATE users SET name=?, contact=? WHERE id=?', name, contact, req.user.id);
  res.json(me({ ...req.user, name, contact }));
});

/* ---------- library ---------- */
const beatOut = (b) => ({
  id: b.id, title: b.title, filename: b.filename, path: b.rel_path, ext: b.ext, size: b.size, date: b.date, dateSource: b.date_source, status: b.status, error: b.error,
  duration: b.duration, bpm: b.bpm, key: b.key, peaks: b.peaks ? JSON.parse(b.peaks) : null, createdAt: b.created_at,
  ...Object.fromEntries(['artist', 'genre'].map((k) => [k, { id: b[`${k}_id`], source: b[`${k}_source`], conf: b[`${k}_conf`], why: b[`${k}_why`],
    scores: b[`${k}_scores`] ? JSON.parse(b[`${k}_scores`]) : null, unsure: b[`${k}_source`] === 'audio' && b[`${k}_conf`] < REVIEW_BELOW }])),
});
const labelsOf = (uid) => all('SELECT id,kind,name,slot,active,base FROM labels WHERE user_id=? ORDER BY slot IS NULL, slot', uid).map((l) => ({ ...l, active: !!l.active }));
function sharesOf(uid) {
  const rows = all('SELECT * FROM shares WHERE user_id=? ORDER BY created_at DESC', uid);
  const beats = all('SELECT sb.share_id,sb.beat_id FROM share_beats sb JOIN shares s ON s.id=sb.share_id JOIN beats b ON b.id=sb.beat_id WHERE s.user_id=? AND b.deleted_at IS NULL ORDER BY sb.pos', uid);
  const stats = all('SELECT st.share_id,st.beat_id,st.kind,SUM(st.n) n FROM share_stats st JOIN shares s ON s.id=st.share_id WHERE s.user_id=? GROUP BY 1,2,3', uid);
  return rows.map((s) => {
    const st = {}; for (const r of stats) if (r.share_id === s.id) (st[r.beat_id] ||= { play: 0, like: 0, download: 0 })[r.kind] = r.n;
    return { id: s.id, slug: s.slug, title: s.title, note: s.note, downloads: !!s.downloads, active: !!s.active, createdAt: s.created_at, beats: beats.filter((x) => x.share_id === s.id).map((x) => x.beat_id), stats: st };
  });
}
app.get('/api/library', auth, (req, res) => res.json({
  beats: all('SELECT * FROM beats WHERE user_id=? AND deleted_at IS NULL ORDER BY date DESC, created_at DESC', req.user.id).map(beatOut),
  labels: labelsOf(req.user.id), shares: sharesOf(req.user.id),
}));
app.get('/api/beats/:id', auth, (req, res) => {
  const b = get('SELECT * FROM beats WHERE id=? AND user_id=? AND deleted_at IS NULL', req.params.id, req.user.id);
  if (!b) throw bad(404, 'That beat is gone.');
  res.json({ beat: beatOut(b), labels: labelsOf(req.user.id) });
});
app.get('/api/catalog', auth, (_q, res) => res.json({ artists: ARTISTS.map((a) => ({ name: a.name, genres: a.genres })), genres: GENRES.map((g) => g.name), starters: STARTER_ARTISTS }));

app.get('/api/events', auth, (req, res) => {
  res.set({ 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', 'X-Accel-Buffering': 'no' }); res.flushHeaders(); res.write(': hi\n\n');
  const off = listen(req.user.id, res), beat = setInterval(() => res.write(': ping\n\n'), 25000);
  req.on('close', () => { clearInterval(beat); off(); });
});

/** Which of these files are already here? Lets a re-dropped folder skip straight past them. */
app.post('/api/upload/check', auth, (req, res) => {
  const have = new Set(all('SELECT rel_path,size,mtime FROM beats WHERE user_id=? AND deleted_at IS NULL', req.user.id).map((b) => `${b.rel_path}|${b.size}|${b.mtime}`));
  res.json({ skip: (Array.isArray(req.body?.files) ? req.body.files : []).map((f) => have.has(`${f.path}|${f.size}|${f.mtime}`)) });
});
app.post('/api/upload', auth, async (req, res) => {
  const rel = String(req.query.path || '').replace(/\\/g, '/').split('/').filter((s) => s && s !== '.' && s !== '..').join('/').slice(0, 1000);
  const filename = rel.split('/').pop() || '', ext = (/\.([a-z0-9]+)$/i.exec(filename)?.[1] || '').toLowerCase();
  if (!AUDIO.has(ext)) throw bad(415, 'Only audio files can be added.');
  if (+req.headers['content-length'] > MAX) throw bad(413, `Files can be up to ${MAX / 1048576} MB.`);
  const id = randomUUID(), tmp = join(TMP, id), hash = createHash('sha256'); let size = 0;
  try {
    await pipeline(req, new Transform({ transform(c, _e, cb) { size += c.length; if (size > MAX) return cb(bad(413, `Files can be up to ${MAX / 1048576} MB.`)); hash.update(c); cb(null, c); } }), createWriteStream(tmp));
    if (!size) throw bad(400, 'This file is empty.');
    const h = hash.digest('hex'), dup = get('SELECT * FROM beats WHERE user_id=? AND hash=?', req.user.id, h);
    if (dup) {
      rmSync(tmp, { force: true });
      if (dup.deleted_at) { run('UPDATE beats SET deleted_at=NULL WHERE id=?', dup.id); if (dup.status !== 'ready') enqueue(dup.id, req.user.id); emit(req.user.id, { type: 'beat', id: dup.id }); }
      return res.json({ id: dup.id, duplicate: !dup.deleted_at });
    }
    renameSync(tmp, join(ORIG, `${id}.${ext}`));
    const mtime = Math.round(+req.query.mtime) || 0;
    run('INSERT INTO beats(id,user_id,title,filename,rel_path,ext,size,mtime,hash,date,date_source,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)',
      id, req.user.id, filename.replace(/\.[^.]+$/, ''), filename, rel, ext, size, mtime, h, new Date(mtime > 0 && mtime < Date.now() + DAY ? mtime : Date.now()).toISOString().slice(0, 10), 'file', Date.now());
    enqueue(id, req.user.id); res.json({ id });
  } catch (e) { rmSync(tmp, { force: true }); throw e; }
});

const mine = (list, uid, trashed = false) => list.filter((id) => get(`SELECT 1 FROM beats WHERE id=? AND user_id=? AND deleted_at IS ${trashed ? 'NOT ' : ''}NULL`, id, uid));
app.patch('/api/beats', auth, (req, res) => {
  const b = req.body || {}, list = mine(ids(b.ids), req.user.id), uid = req.user.id;
  let relearn = false;
  tx(() => {
    for (const kind of ['artist', 'genre']) {
      if (b[kind] === undefined) continue;
      relearn = true;
      if (b[kind] === 'auto') { for (const id of list) run(`UPDATE beats SET ${kind}_source=NULL WHERE id=?`, id); continue; }
      const name = str(b[kind], 40), l = name ? ensureLabel(uid, kind, name) : null;
      for (const id of list) run(`UPDATE beats SET ${kind}_id=?, ${kind}_source='manual', ${kind}_conf=1, ${kind}_why='You set this', ${kind}_scores=NULL WHERE id=?`, l?.id || null, id);
    }
    if (b.title !== undefined) { const t = str(b.title, 120); if (!t) throw bad(400, 'Give the beat a name.'); for (const id of list) run('UPDATE beats SET title=?, title_edited=1 WHERE id=?', t, id); }
    if (b.date !== undefined) { if (!/^\d{4}-\d\d-\d\d$/.test(b.date) || Number.isNaN(Date.parse(b.date))) throw bad(400, 'That date isn’t valid.'); for (const id of list) run("UPDATE beats SET date=?, date_source='manual' WHERE id=?", b.date, id); }
    if (b.bpm !== undefined) { if (!(b.bpm >= 30 && b.bpm <= 300)) throw bad(400, 'BPM should be between 30 and 300.'); for (const id of list) run('UPDATE beats SET bpm=? WHERE id=?', +b.bpm, id); }
    if (b.key !== undefined) { if (!/^[A-G]#? (major|minor)$/.test(b.key)) throw bad(400, 'That key isn’t valid.'); for (const id of list) run('UPDATE beats SET key=? WHERE id=?', b.key, id); }
  });
  if (relearn) reclassify(uid); else emit(uid, { type: 'refresh' });
  res.json({ n: list.length });
});
app.post('/api/beats/delete', auth, (req, res) => { const l = mine(ids(req.body?.ids), req.user.id); for (const id of l) run('UPDATE beats SET deleted_at=? WHERE id=?', Date.now(), id); emit(req.user.id, { type: 'refresh' }); res.json({ n: l.length }); });
app.post('/api/beats/restore', auth, (req, res) => { const l = mine(ids(req.body?.ids), req.user.id, true); for (const id of l) run('UPDATE beats SET deleted_at=NULL WHERE id=?', id); emit(req.user.id, { type: 'refresh' }); res.json({ n: l.length }); });

/* The artists and genres to sort into */
app.put('/api/lanes', auth, (req, res) => {
  const uid = req.user.id;
  tx(() => {
    for (const kind of ['artist', 'genre']) {
      const want = Array.isArray(req.body?.[`${kind}s`]) ? req.body[`${kind}s`].slice(0, 60) : [];
      run('UPDATE labels SET active=0 WHERE user_id=? AND kind=?', uid, kind);
      for (const w of want) { const name = str(typeof w === 'string' ? w : w?.name, 40); if (!name) continue; const l = ensureLabel(uid, kind, name, { base: str(w?.base, 40) || null }); run('UPDATE labels SET active=1, base=COALESCE(?,base) WHERE id=?', str(w?.base, 40) || null, l.id); }
    }
    run('UPDATE users SET onboarded=1 WHERE id=?', uid);
  });
  reclassify(uid); res.json({ labels: labelsOf(uid) });
});

/* ---------- playback & downloads ---------- */
const send = (res, path, type) => res.sendFile(path, { headers: { 'Content-Type': type, 'Cache-Control': 'private, max-age=86400' }, dotfiles: 'allow' }, (e) => { if (e && !res.headersSent) res.status(404).end(); });
const stream = (res, b) => { const p = join(PREV, `${b.id}.mp3`); if (!existsSync(p)) throw bad(404, 'Still preparing this beat.'); send(res, p, 'audio/mpeg'); };
const saveName = (b, used) => { const base = (b.title || b.filename).replace(/[\\/:*?"<>|\x00-\x1f]/g, '_').trim() || 'beat'; const tail = `${b.bpm ? ` ${Math.round(b.bpm)}bpm` : ''}${b.key ? ` ${b.key.replace(' minor', 'm').replace(' major', '')}` : ''}`; let n = `${base}${tail}.${b.ext}`, i = 2; while (used?.has(n)) n = `${base}${tail} (${i++}).${b.ext}`; used?.add(n); return n; };
const download = (res, b) => res.download(join(ORIG, `${b.id}.${b.ext}`), saveName(b), { dotfiles: 'allow' }, (e) => { if (e && !res.headersSent) res.status(404).end(); });
const own = (req) => { const b = get('SELECT * FROM beats WHERE id=? AND user_id=? AND deleted_at IS NULL', req.params.id, req.user.id); if (!b) throw bad(404, 'That beat is gone.'); return b; };
app.get('/api/beats/:id/stream', auth, (req, res) => stream(res, own(req)));
app.get('/api/beats/:id/download', auth, (req, res) => download(res, own(req)));

/* ---------- shared folders ---------- */
const ALPHA = 'abcdefghjkmnpqrstuvwxyz23456789';
const slugFor = (t) => `${t.normalize('NFKD').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 32).replace(/-$/, '') || 'beats'}-${[...randomBytes(8)].map((b) => ALPHA[b % ALPHA.length]).join('')}`;
const addBeats = (sid, list) => { let pos = get('SELECT COALESCE(MAX(pos),0) p FROM share_beats WHERE share_id=?', sid).p; for (const id of list) run('INSERT OR IGNORE INTO share_beats VALUES(?,?,?)', sid, id, ++pos); };
const myShare = (req) => { const s = get('SELECT * FROM shares WHERE id=? AND user_id=?', req.params.id, req.user.id); if (!s) throw bad(404, 'That folder is gone.'); return s; };
const shareOut = (req, id) => sharesOf(req.user.id).find((s) => s.id === id);
app.post('/api/shares', auth, (req, res) => {
  const title = str(req.body?.title, 80) || 'Beats', list = mine(ids(req.body?.ids), req.user.id), id = randomUUID();
  tx(() => { run('INSERT INTO shares(id,user_id,slug,title,note,downloads,created_at) VALUES(?,?,?,?,?,?,?)', id, req.user.id, slugFor(title), title, str(req.body?.note, 500), req.body?.downloads === false ? 0 : 1, Date.now()); addBeats(id, list); });
  res.json(shareOut(req, id));
});
app.patch('/api/shares/:id', auth, (req, res) => {
  const s = myShare(req), b = req.body || {};
  tx(() => {
    run('UPDATE shares SET title=?, note=?, downloads=?, active=? WHERE id=?', str(b.title, 80) || s.title, b.note === undefined ? s.note : str(b.note, 500), b.downloads === undefined ? s.downloads : +!!b.downloads, b.active === undefined ? s.active : +!!b.active, s.id);
    if (b.add) addBeats(s.id, mine(ids(b.add), req.user.id));
    if (b.remove) for (const id of ids(b.remove)) run('DELETE FROM share_beats WHERE share_id=? AND beat_id=?', s.id, id);
  });
  res.json(shareOut(req, s.id));
});
app.delete('/api/shares/:id', auth, (req, res) => { run('DELETE FROM shares WHERE id=?', myShare(req).id); res.json({}); });

const pub = (slug) => get('SELECT s.*, u.name producer, u.contact contact FROM shares s JOIN users u ON u.id=s.user_id WHERE s.slug=? AND s.active=1', slug);
const pubOr404 = (slug) => { const s = pub(slug); if (!s) throw bad(404, 'This folder isn’t available any more.'); return s; };
const pubBeats = (sid) => all(`SELECT b.*, a.name an, a.slot aslot, g.name gn FROM share_beats sb JOIN beats b ON b.id=sb.beat_id LEFT JOIN labels a ON a.id=b.artist_id LEFT JOIN labels g ON g.id=b.genre_id WHERE sb.share_id=? AND b.deleted_at IS NULL AND b.status='ready' ORDER BY sb.pos`, sid);
const pubBeat = (s, id) => { const b = get('SELECT b.* FROM share_beats sb JOIN beats b ON b.id=sb.beat_id WHERE sb.share_id=? AND b.id=? AND b.deleted_at IS NULL', s.id, id); if (!b) throw bad(404, 'That beat isn’t in this folder.'); return b; };
app.get('/api/p/:slug', (req, res) => {
  const s = pubOr404(req.params.slug), u = userOf(req);
  res.set('Cache-Control', 'no-store').json({
    title: s.title, note: s.note, downloads: !!s.downloads, producer: s.producer, contact: s.contact, owner: u?.id === s.user_id,
    beats: pubBeats(s.id).map((b) => ({ id: b.id, title: b.title, duration: b.duration, bpm: b.bpm, key: b.key, peaks: JSON.parse(b.peaks), artist: b.an, slot: b.aslot, genre: b.gn, ext: b.ext })),
  });
});
app.get('/api/p/:slug/stream/:id', (req, res) => stream(res, pubBeat(pubOr404(req.params.slug), req.params.id)));
const count = (req, s, beatId, kind) => {
  const visitor = str(req.body?.visitor || req.query.v, 40) || sha(`${req.ip}`).slice(0, 16);
  if (userOf(req)?.id === s.user_id) return;                       // your own listening doesn't count
  run('INSERT INTO share_stats VALUES(?,?,?,?,1) ON CONFLICT DO UPDATE SET n=CASE WHEN kind=? THEN 1 ELSE n+1 END', s.id, beatId, kind, visitor, 'like');
  emit(s.user_id, { type: 'stats' });
};
app.get('/api/p/:slug/download/:id', (req, res) => {
  const s = pubOr404(req.params.slug); if (!s.downloads) throw bad(403, 'Downloads are off for this folder.');
  const b = pubBeat(s, req.params.id); count(req, s, b.id, 'download'); download(res, b);
});
app.get('/api/p/:slug/zip', (req, res) => {
  const s = pubOr404(req.params.slug); if (!s.downloads) throw bad(403, 'Downloads are off for this folder.');
  const beats = pubBeats(s.id), used = new Set(), zip = archiver('zip', { store: true });
  res.attachment(`${s.title.replace(/[\\/:*?"<>|\x00-\x1f]/g, '_')}.zip`);
  zip.on('error', () => res.destroy()); res.on('close', () => zip.abort()); zip.pipe(res);
  for (const b of beats) { zip.file(join(ORIG, `${b.id}.${b.ext}`), { name: saveName(b, used) }); count(req, s, b.id, 'download'); }
  zip.finalize();
});
app.post('/api/p/:slug/event', throttle(600, 6e5), (req, res) => {
  const s = pubOr404(req.params.slug), b = pubBeat(s, str(req.body?.beat)), kind = req.body?.kind;
  if (kind === 'unlike') { run("DELETE FROM share_stats WHERE share_id=? AND beat_id=? AND kind='like' AND visitor=?", s.id, b.id, str(req.body?.visitor, 40)); emit(s.user_id, { type: 'stats' }); }
  else if (['play', 'like'].includes(kind)) count(req, s, b.id, kind); else throw bad(400, 'Unknown event.');
  res.json({});
});
app.use('/api', (_q, _r, next) => next(bad(404, 'Not found.')));

/* ---------- pages ---------- */
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
app.use(express.static(DIST, { index: false, setHeaders: (res, p) => p.includes('assets') && res.set('Cache-Control', 'public, max-age=31536000, immutable') }));
app.get('/{*path}', (req, res) => {
  const f = join(DIST, 'index.html');
  if (!existsSync(f)) return res.status(503).type('text').send('Run "npm run build" first.');
  let html = readFileSync(f, 'utf8'); const m = /^\/s\/([^/]+)\/?$/.exec(req.path);
  if (m) {
    const s = pub(m[1]); res.set('X-Robots-Tag', 'noindex'); if (!s) res.status(404);
    const n = s ? pubBeats(s.id).length : 0, t = s ? `${s.title} by ${s.producer}` : 'Folder not available', d = s ? s.note || `${n} ${n === 1 ? 'beat' : 'beats'} to preview. No sign-in needed.` : '';
    html = html.replace(/<title>.*?<\/title>/, () => `<title>${esc(t)}</title><meta property="og:title" content="${esc(t)}"><meta property="og:description" content="${esc(d)}"><meta property="og:type" content="music.playlist"><meta name="description" content="${esc(d)}">`);
  }
  res.set('Cache-Control', 'no-cache').type('html').send(html);
});
app.use((e, _q, res, _n) => {
  if (res.headersSent) return res.destroy();
  const status = e.status || (e.code === 'ERR_STREAM_PREMATURE_CLOSE' ? 400 : e.code === 'ENOSPC' ? 507 : 500);
  if (status >= 500) console.error(e);
  res.status(status).json({ error: status === 507 ? 'The server is out of storage.' : status >= 500 ? 'Something went wrong on the server.' : e.message });
});

for (const f of readdirSync(TMP)) rmSync(join(TMP, f), { force: true });
const sweep = () => { run('DELETE FROM sessions WHERE expires<?', Date.now()); purgeTrash(); for (const [k, t] of tries) if (t.at(-1) < Date.now() - 6e5) tries.delete(k); };
sweep(); setInterval(sweep, 36e5).unref(); resume();
const port = +process.env.PORT || 4000;
const server = app.listen(port, () => console.log(`Crate is running at http://localhost:${port}`));
server.requestTimeout = 0; // large WAVs on slow connections
