import { ARTISTS, GENRES, findArtist, findGenre } from './catalog.js';

export const norm = (s) =>
  ` ${String(s).normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\$/g, 's').replace(/['’]/g, '').replace(/[^a-z0-9]+/g, ' ').trim()} `;

const stripExt = (s) => s.replace(/\.[a-z0-9]{2,4}$/i, '');
const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Position of `alias` in normalised text, or -1. Ambiguous words only count when used as a label. */
function locate(text, alias, strict) {
  const at = text.indexOf(` ${alias} `);
  if (at < 0 || !strict) return at;
  const labelled = new RegExp(` ${escapeRe(alias)} (?:(?:x|and) [a-z0-9 ]+? )?(?:type|style|beats?|music) `);
  const m = labelled.exec(text);
  if (m) return m.index;
  const alone = text.replace(/ (?:\d+|my|the|new|old|beats?|type|folder|pack|vol) (?=)/g, ' ').trim() === alias;
  return alone ? at : -1;
}

function dictionary(kind, labels) {
  const base = (kind === 'artist' ? ARTISTS : GENRES).map((e) => ({
    name: e.name, aliases: e.aliases, strict: new Set(e.strict || []),
  }));
  const known = new Set(base.map((e) => e.name.toLowerCase()));
  for (const l of labels) {
    if (l.kind !== kind || known.has(l.name.toLowerCase())) continue;
    const alias = norm(l.name).trim();
    if (alias) base.push({ name: l.name, aliases: [alias], strict: new Set(alias.length < 4 ? [alias] : []) });
  }
  return base;
}

function matchText(raw, dict, lanes) {
  const text = norm(stripExt(raw));
  const hits = [];
  for (const e of dict) {
    let best = null;
    for (const alias of e.aliases) {
      const at = locate(text, alias, e.strict.has(alias));
      if (at >= 0 && (!best || alias.length > best.len)) best = { name: e.name, at, len: alias.length };
    }
    if (best) hits.push(best);
  }
  // "Trap Soul" beats "Soul"; "Pop Smoke" beats "Pop".
  const kept = hits.filter((h) => !hits.some((o) => o !== h && o.len > h.len && h.at >= o.at && h.at + h.len <= o.at + o.len));
  kept.sort((x, y) => (lanes.has(y.name) - lanes.has(x.name)) || x.at - y.at);
  return kept.map((h) => h.name);
}

const NOT_ARTISTS = new Set(('free dark sad hard melodic guitar piano trap drill rnb chill ambient emotional hype club vocal sample soul pop lofi rage ' +
  'untitled new old beat type instrumental freestyle bouncy aggressive happy smooth wavy spacey this my for profit non').split(' '));

/** "[FREE] Night - Osamason type beat" -> "Osamason", for artists the catalogue has never heard of. */
export function unknownArtist(filename) {
  const m = /([^\-–—_()[\]{}"“”|~]+?)[\s_]+type[\s_]*beat/i.exec(stripExt(filename).replace(/_/g, ' '));
  if (!m) return null;
  const first = m[1].split(/\s+(?:x|feat\.?|ft\.?)\s+|[&/,+]/i)[0];
  const words = first.trim().split(/\s+/).filter((w) => w && !NOT_ARTISTS.has(w.toLowerCase()) && !/^\d+(bpm)?$/i.test(w));
  if (!words.length || words.length > 3) return null;
  const name = words.map((w) => (w === w.toLowerCase() ? w[0].toUpperCase() + w.slice(1) : w)).join(' ');
  return name.length > 1 && name.length <= 40 ? name : null;
}

/** Where the file itself tells us the answer: file name, then nearest folder, then embedded tags. */
function fromText(kind, beat, labels, lanes) {
  const dict = dictionary(kind, labels);
  const segs = beat.rel_path.split('/');
  const file = segs.pop();
  let hit = matchText(file, dict, lanes);
  if (hit.length) return { name: hit[0], also: hit.slice(1), source: 'name', conf: 0.98, why: `“${hit[0]}” is in the file name` };
  if (kind === 'artist') {
    const u = unknownArtist(file);
    if (u && !dictionary('genre', labels).some((g) => g.aliases.includes(norm(u).trim())))
      return { name: u, also: [], source: 'name', conf: 0.9, why: `The file is labelled “${u} type beat”` };
  }
  for (const seg of segs.reverse()) {
    hit = matchText(seg, dict, lanes);
    if (hit.length) return { name: hit[0], also: hit.slice(1), source: 'folder', conf: 0.95, why: `It was in the folder “${seg}”` };
  }
  const t = beat.tags || {};
  for (const v of kind === 'artist' ? [t.title, t.comment, t.album] : [t.genre, t.title, t.comment]) {
    if (!v) continue;
    hit = matchText(v, dict, lanes);
    if (hit.length) return { name: hit[0], also: [], source: 'tag', conf: 0.9, why: `The file’s tags mention ${hit[0]}` };
  }
  return null;
}

const SIGMA = { bass: 0.2, bright: 0.2, hats: 0.25, punch: 0.25, minor: 0.45 };
const DIMS = Object.keys(SIGMA);

function bpmMiss(bpm, [lo, hi]) {
  let best = Infinity;
  for (const [mult, penalty] of [[1, 0], [2, 0.25], [0.5, 0.25]]) {
    const b = bpm * mult;
    const oct = b < lo ? Math.log2(lo / b) : b > hi ? Math.log2(b / hi) : 0;
    best = Math.min(best, oct / 0.12 + penalty);
  }
  return Math.min(best, 4);
}

/** Pull a stock profile toward the user's own labelled beats. More examples, more pull. */
function learn(profile, examples) {
  const n = examples.length;
  if (!n) return profile;
  if (!profile && n < 3) return null;
  const k = profile ? 4 : 0;
  const out = { n };
  for (const d of DIMS) {
    const mean = examples.reduce((s, e) => s + e[d], 0) / n;
    out[d] = ((profile ? profile[d] * k : 0) + mean * n) / (k + n);
  }
  const bpms = examples.map((e) => e.bpm).sort((x, y) => x - y);
  const q = (t) => bpms[Math.min(n - 1, Math.floor(t * n))];
  const range = [q(0.15) * 0.98, q(0.85) * 1.02];
  out.bpm = !profile ? range : n >= 5 ? range : profile.bpm;
  return out;
}

export function buildProfiles(kind, labels, beats) {
  const out = new Map();
  for (const l of labels.filter((x) => x.kind === kind)) {
    const stock = kind === 'artist' ? findArtist(l.name) : findGenre(l.name);
    const base = stock?.profile || (l.base && findGenre(l.base)?.profile) || null;
    const ex = beats.filter((b) => b.features && b[`${kind}_id`] === l.id && b[`${kind}_source`] !== 'audio').map((b) => ({ ...b.features, bpm: b.bpm }));
    const prof = learn(base, ex);
    if (prof) out.set(l.name, prof);
  }
  return out;
}

function describe(b) {
  const f = b.features;
  const bits = [`${Math.round(b.bpm)} BPM`, f.minor > 0.5 ? 'minor key' : 'major key'];
  bits.push(f.bass > 0.65 ? 'heavy low end' : f.bass < 0.35 ? 'light low end' : 'balanced low end');
  if (f.bright > 0.6) bits.push('bright top'); else if (f.bright < 0.3) bits.push('dark top');
  if (f.hats > 0.6) bits.push('busy hats');
  return bits.join(', ');
}

function byEar(beat, profiles, prior) {
  const f = beat.features;
  if (!f || !profiles.size) return null;
  const scored = [...profiles].map(([name, pr]) => {
    let d = (bpmMiss(beat.bpm, pr.bpm) ** 2) * 1.2;
    for (const k of DIMS) d += ((f[k] - pr[k]) / SIGMA[k]) ** 2;
    return { name, logit: -d / 2 + (prior?.(name) || 0), d };
  }).sort((x, y) => y.logit - x.logit);
  const top = scored[0].logit;
  const z = scored.reduce((s, x) => s + Math.exp(x.logit - top), 0);
  const scores = scored.slice(0, 3).map((x) => ({ name: x.name, p: Math.exp(x.logit - top) / z }));
  // A clear winner that still fits badly is not a confident answer.
  const fit = Math.exp(-Math.max(0, scored[0].d - 5) / 14);
  return { name: scored[0].name, scores, conf: Math.min(0.9, scores[0].p * fit), source: 'audio', why: `Sounds closest: ${describe(beat)}` };
}

export const REVIEW_BELOW = 0.55;

/**
 * Classify one beat. `lanes` are the artists/genres the user asked to sort into.
 * An explicit name always wins, even outside the lanes: the user wrote it down.
 */
export function classify(beat, { labels, artistProfiles, genreProfiles }) {
  const lane = (kind) => new Set(labels.filter((l) => l.kind === kind && l.active).map((l) => l.name));
  const al = lane('artist'), gl = lane('genre');
  const only = (m, set) => (set.size ? new Map([...m].filter(([n]) => set.has(n))) : m);

  let artist = fromText('artist', beat, labels, al);
  let genre = fromText('genre', beat, labels, gl);
  // The artist's own name can contain a genre word ("Pop Smoke").
  if (genre && artist && genre.source === artist.source && norm(artist.name).includes(norm(genre.name))) genre = null;

  if (!artist) {
    const g = genre && genre.source !== 'audio' ? genre.name : null;
    artist = byEar(beat, only(artistProfiles, al), g && ((n) => (findArtist(n)?.genres.includes(g) ? 1.5 : 0)));
  }
  if (!genre) {
    const home = artist && (artist.source !== 'audio' || artist.conf >= REVIEW_BELOW) ? findArtist(artist.name)?.genres : null;
    genre = byEar(beat, only(genreProfiles, gl), home && ((n) => (home[0] === n ? 3 : home.includes(n) ? 2 : 0)));
    if (genre && home?.includes(genre.name)) genre.why = `Typical for ${artist.name}, and it fits: ${describe(beat)}`;
  }
  return { artist, genre };
}

/* ---------- facts written in the path ---------- */

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const MONTH_RE = '(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)';
const iso = (y, m, d = 1) => {
  y = +y; m = +m; d = +d;
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (y < 1995 || dt.getTime() > Date.now() + 864e5 || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) return null;
  return dt.toISOString().slice(0, 10);
};
const mon = (s) => MONTHS.indexOf(s.slice(0, 3).toLowerCase()) + 1;

function dateIn(text) {
  const s = ` ${text} `;
  let m;
  if ((m = /\D((?:19|20)\d\d)[-_. ]?(0[1-9]|1[0-2])[-_. ]?(0[1-9]|[12]\d|3[01])\D/.exec(s))) { const r = iso(m[1], m[2], m[3]); if (r) return r; }
  if ((m = /\D(\d{1,2})[-_. /](\d{1,2})[-_. /](20\d\d)\D/.exec(s))) {
    // 03-04-2024 is ambiguous between regions, so only trust it when one side must be the day.
    const [x, y] = [+m[1], +m[2]];
    const r = x > 12 ? iso(m[3], y, x) : y > 12 ? iso(m[3], x, y) : x === y ? iso(m[3], x, y) : null;
    if (r) return r;
  }
  if ((m = new RegExp(`[^a-z]${MONTH_RE}[^a-z0-9]*(?:(\\d{1,2})(?:st|nd|rd|th)?[^0-9]+)?(20\\d\\d)\\D`, 'i').exec(s))) { const r = iso(m[3], mon(m[1]), m[2] || 1); if (r) return r; }
  if ((m = new RegExp(`\\D(20\\d\\d)[^a-z0-9]*${MONTH_RE}[^a-z]`, 'i').exec(s))) { const r = iso(m[1], mon(m[2])); if (r) return r; }
  if ((m = /\D(20\d\d)[-_. ](0[1-9]|1[0-2])\D/.exec(s))) return iso(m[1], m[2]);
  if ((m = /(?<!\d[-_. ]?)(?<!\d)(0[1-9]|1[0-2])[-_. ](20\d\d)\D/.exec(s))) return iso(m[2], m[1]);
  return null;
}

/** Best available date: file name, folders ("2024/March"), embedded date, then last-modified. */
export function findDate(relPath, tags, mtime) {
  const segs = relPath.split('/');
  const file = stripExt(segs.pop());
  const named = dateIn(file);
  if (named) return { date: named, source: 'name' };
  for (let i = segs.length - 1; i >= 0; i--) { const d = dateIn(segs[i]); if (d) return { date: d, source: 'folder' }; }
  const yi = segs.findIndex((s) => /^\s*20\d\d\s*$/.test(s));
  if (yi >= 0) for (const s of segs.slice(yi + 1)) {
    const m = new RegExp(`(?:^|[^a-z])${MONTH_RE}(?:[^a-z]|$)`, 'i').exec(s) || /^\s*(0?[1-9]|1[0-2])\s*$/.exec(s);
    const d = m && iso(segs[yi], /\d/.test(m[1]) ? m[1] : mon(m[1]));
    if (d) return { date: d, source: 'folder' };
  }
  for (const v of [tags?.date, tags?.creation_time]) {
    const m = v && /^(\d{4})-(\d\d)(?:-(\d\d))?/.exec(v);
    const d = m && iso(m[1], m[2], m[3] || 1);
    if (d) return { date: d, source: 'tag' };
  }
  const t = mtime > 0 && mtime < Date.now() + 864e5 ? mtime : Date.now();
  return { date: new Date(t).toISOString().slice(0, 10), source: 'file' };
}

export function findBpm(filename, tags) {
  const s = stripExt(filename);
  const m = /(?:^|[^\d.])(\d{2,3}(?:\.\d{1,2})?)[\s_-]*bpm/i.exec(s) || /bpm[\s_-]*(\d{2,3}(?:\.\d{1,2})?)(?!\d)/i.exec(s);
  const v = m ? +m[1] : parseFloat(tags?.tbpm || tags?.bpm || '');
  return v >= 40 && v <= 240 ? v : null;
}

const FLATS = { Db: 'C#', Eb: 'D#', Gb: 'F#', Ab: 'G#', Bb: 'A#', Cb: 'B', Fb: 'E' };
export function findKey(filename, tags) {
  const parse = (s) => {
    const m = /(?:^|[\s_\-([,])([A-G])\s?(#|b|♯|♭|sharp|flat)?[\s_]?(minor|major|min|maj|m)(?=$|[\s_\-)\],.\d])/.exec(s)
      || /(?:^|[\s_\-([,])([a-g])\s?(#|b|sharp|flat)?[\s_]?(minor|major|min|maj)(?=$|[\s_\-)\],.\d])/i.exec(s);
    if (!m) return null;
    const acc = /^(#|♯|sharp)$/i.test(m[2] || '') ? '#' : m[2] ? 'b' : '';
    let root = m[1].toUpperCase() + acc;
    root = FLATS[root] || root;
    return `${root} ${/^maj/i.test(m[3]) ? 'major' : 'minor'}`;
  };
  return parse(stripExt(filename)) || (tags?.tkey || tags?.initialkey ? parse(` ${tags.tkey || tags.initialkey}`) : null);
}

/** "[FREE] MIDNIGHT - Weeknd Type Beat 140bpm Cm" -> "Midnight" */
export function cleanTitle(filename, names = []) {
  const raw = stripExt(filename).replace(/_/g, ' ');
  const quoted = /["“]([^"”]{2,60})["”]/.exec(raw);
  let s = quoted ? quoted[1] : raw;
  s = s.replace(/[([{][^)\]}]*(?:type|free|bpm|prod|master|mix|\bm(?:in|aj)\b)[^)\]}]*[)\]}]/gi, ' ')
    .replace(/\(\s*\d+\s*\)$/, ' ')
    .replace(/\bfree(?: for profit| for non profit| dl| download)?\b(?=\s*[-)\]]|\s+(?:download|dl))/gi, ' ')
    .replace(/(\d{2,3}(?:\.\d+)?[\s-]*bpm)[\s-]+[A-G][#b]?m?(?=$|[\s\-)\],])/gi, '$1')
    .replace(/\d{2,3}(?:\.\d+)?[\s-]*bpm|bpm[\s-]*\d{2,3}/gi, ' ')
    .replace(/(^|[\s\-([,])[A-G]\s?(?:#|b)?\s?(?:minor|major|min|maj|m)(?=$|[\s\-)\],])/g, '$1 ')
    .replace(/\b20\d\d[-. ]\d\d(?:[-. ]\d\d)?\b/g, ' ')
    .replace(/\bprod\.?(?: by)?\s+\S+|@\S+/gi, ' ');
  const parts = s.split(/\s+[-–—|~]+\s+|\s+-|-\s+/).map((x) => x.trim()).filter(Boolean);
  const isLabel = (x) => /type\s*beat|^type$/i.test(x);
  let pick = parts.find((x) => !isLabel(x) && /[a-z]{2}|\d/i.test(x) && !names.some((n) => norm(n) === norm(x)));
  if (!pick) {
    pick = parts[0] || s;
    for (const n of [...names].sort((x, y) => y.length - x.length)) pick = pick.replace(new RegExp(`\\b${escapeRe(n)}\\b`, 'ig'), ' ');
    pick = pick.replace(/\b(?:the\s+)?(?:\S+\s+)?type\s*beat\b/gi, ' ');
  }
  pick = pick.replace(/\s+/g, ' ').replace(/^[\s\-.,#]+|[\s\-.,]+$/g, '').trim();
  if (!/[\p{L}\p{N}]/u.test(pick)) pick = raw.replace(/\s+/g, ' ').trim();
  if (pick === pick.toUpperCase() || pick === pick.toLowerCase()) pick = pick.toLowerCase().replace(/(^|\s)\p{L}/gu, (c) => c.toUpperCase());
  return pick.slice(0, 120);
}
