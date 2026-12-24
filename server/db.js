import { mkdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

export const DATA = resolve(process.env.DATA_DIR || 'data');
export const ORIG = join(DATA, 'originals'), PREV = join(DATA, 'previews'), TMP = join(DATA, 'tmp');
for (const d of [ORIG, PREV, TMP]) mkdirSync(d, { recursive: true });

export const db = new DatabaseSync(join(DATA, 'crate.db'));
db.exec(`
PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000;
CREATE TABLE IF NOT EXISTS users(id TEXT PRIMARY KEY, email TEXT UNIQUE NOT NULL, name TEXT NOT NULL, contact TEXT DEFAULT '', pass TEXT NOT NULL, onboarded INTEGER DEFAULT 0, created_at INTEGER);
CREATE TABLE IF NOT EXISTS sessions(token TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, expires INTEGER);
CREATE TABLE IF NOT EXISTS labels(id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, kind TEXT NOT NULL, name TEXT NOT NULL COLLATE NOCASE, slot INTEGER, active INTEGER DEFAULT 0, base TEXT, UNIQUE(user_id, kind, name));
CREATE TABLE IF NOT EXISTS beats(id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title TEXT, title_edited INTEGER DEFAULT 0, filename TEXT, rel_path TEXT, ext TEXT, size INTEGER, mtime INTEGER, hash TEXT,
  date TEXT, date_source TEXT, status TEXT DEFAULT 'queued', error TEXT, duration REAL, bpm REAL, key TEXT, peaks TEXT, features TEXT, tags TEXT,
  artist_id TEXT REFERENCES labels(id) ON DELETE SET NULL, artist_source TEXT, artist_conf REAL, artist_why TEXT, artist_scores TEXT,
  genre_id TEXT REFERENCES labels(id) ON DELETE SET NULL, genre_source TEXT, genre_conf REAL, genre_why TEXT, genre_scores TEXT,
  created_at INTEGER, deleted_at INTEGER);
CREATE INDEX IF NOT EXISTS beats_user ON beats(user_id, deleted_at);
CREATE UNIQUE INDEX IF NOT EXISTS beats_hash ON beats(user_id, hash);
CREATE TABLE IF NOT EXISTS shares(id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, slug TEXT UNIQUE, title TEXT, note TEXT DEFAULT '', downloads INTEGER DEFAULT 1, active INTEGER DEFAULT 1, created_at INTEGER);
CREATE TABLE IF NOT EXISTS share_beats(share_id TEXT REFERENCES shares(id) ON DELETE CASCADE, beat_id TEXT REFERENCES beats(id) ON DELETE CASCADE, pos INTEGER, PRIMARY KEY(share_id, beat_id));
CREATE TABLE IF NOT EXISTS share_stats(share_id TEXT, beat_id TEXT, kind TEXT, visitor TEXT, n INTEGER DEFAULT 1, PRIMARY KEY(share_id, beat_id, kind, visitor), FOREIGN KEY(share_id, beat_id) REFERENCES share_beats(share_id, beat_id) ON DELETE CASCADE);
`);

const cache = new Map();
const q = (sql) => cache.get(sql) || cache.set(sql, db.prepare(sql)).get(sql);
export const get = (sql, ...a) => q(sql).get(...a);
export const all = (sql, ...a) => q(sql).all(...a);
export const run = (sql, ...a) => q(sql).run(...a);
export function tx(fn) { db.exec('BEGIN'); try { const r = fn(); db.exec('COMMIT'); return r; } catch (e) { db.exec('ROLLBACK'); throw e; } }
