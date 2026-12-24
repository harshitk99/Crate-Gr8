// The whole journey over HTTP: 100 beats in, sorted, shared, streamed and downloaded by a stranger.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { after, before } from 'node:test';
import { build } from '../scripts/demo-library.mjs';

const dir = mkdtempSync(join(tmpdir(), 'crate-e2e-')), PORT = 4600 + Math.floor(Math.random() * 300), B = `http://127.0.0.1:${PORT}/api`;
let srv, cookie = '', jobs;
const call = async (path, { method = 'GET', body, as = cookie, raw } = {}) => {
  const r = await fetch(B + path, { method, headers: { ...(as && { cookie: as }), ...(body && !raw && { 'content-type': 'application/json' }) }, body: raw ? body : body && JSON.stringify(body) });
  const sc = r.headers.get('set-cookie')?.split(';')[0];
  return { status: r.status, headers: r.headers, cookie: sc, json: r.headers.get('content-type')?.includes('json') ? await r.json() : null, res: r };
};
const upload = (path, buf, mtime, as) => call(`/upload?path=${encodeURIComponent(path)}&mtime=${mtime}`, { method: 'POST', body: buf, raw: true, as });

before(async () => {
  jobs = await build(join(dir, 'lib'), 16);
  srv = spawn('node', ['server/index.js'], { env: { ...process.env, PORT, DATA_DIR: join(dir, 'data'), NODE_NO_WARNINGS: '1' }, stdio: ['ignore', 'pipe', 'inherit'] });
  await new Promise((ok) => srv.stdout.once('data', ok));
});
after(() => { srv?.kill(); rmSync(dir, { recursive: true, force: true }); });

test('sort 100 beats, share some, listen as a stranger', async (t) => {
  assert.equal((await call('/library')).status, 401);
  const s = await call('/signup', { method: 'POST', body: { name: 'Nova', email: 'nova@example.com', password: 'longenough' } });
  assert.equal(s.status, 200); cookie = s.cookie;
  await call('/lanes', { method: 'PUT', body: { artists: ['The Weeknd', 'Travis Scott', 'Drake'], genres: [] } });

  const q = [...jobs];
  await Promise.all(Array.from({ length: 4 }, async () => { for (let j; (j = q.shift());) { const r = await upload(j.path, readFileSync(join(dir, 'lib', j.path)), j.mtime); assert.equal(r.status, 200); } }));
  let lib;
  for (;;) { lib = (await call('/library')).json; if (lib.beats.every((b) => ['ready', 'error'].includes(b.status)) && lib.beats.length === 100) break; await new Promise((r) => setTimeout(r, 300)); }
  await new Promise((r) => setTimeout(r, 300)); lib = (await call('/library')).json;

  await t.test('classification', () => {
    const name = new Map(lib.labels.map((l) => [l.id, l.name])), by = new Map(lib.beats.map((b) => [b.path, b]));
    let named = 0, heard = 0, nN = 0, nH = 0, tempo = 0; const out = {}, why = {};
    for (const j of jobs) { const b = by.get(j.path), got = name.get(b.artist.id), ok = got === j.artist; out[got] = (out[got] || 0) + 1; why[b.artist.source] = (why[b.artist.source] || 0) + 1;
      if (j.named) { nN++; named += ok; } else { nH++; heard += ok; } tempo += [1, 2, 0.5].some((m) => Math.abs(b.bpm * m - j.bpm) < 1);
      assert.equal(b.date.slice(0, 7), new Date(j.mtime).toISOString().slice(0, 7), `${j.path} month`); }
    console.log({ out, why, named: `${named}/${nN}`, heard: `${heard}/${nH}`, tempo, unsure: lib.beats.filter((b) => b.artist.unsure).length });
    assert.equal(named, nN); assert.ok(heard / nH > 0.85);
  });

  await t.test('duplicates and junk', async () => {
    const j = jobs[0], buf = readFileSync(join(dir, 'lib', j.path));
    assert.equal((await upload('copy/again.wav', buf, 1)).json.duplicate, true);
    assert.equal((await upload('x/evil.html', buf, 1)).status, 415);
    assert.deepEqual((await call('/upload/check', { method: 'POST', body: { files: [{ path: j.path, size: buf.length, mtime: j.mtime }, { path: 'new.wav', size: 1, mtime: 1 }] } })).json.skip, [true, false]);
  });

  await t.test('corrections stick', async () => {
    const b = lib.beats.find((x) => x.artist.source === 'audio');
    await call('/beats', { method: 'PATCH', body: { ids: [b.id], artist: 'SZA' } });
    await call('/lanes', { method: 'PUT', body: { artists: ['Drake'], genres: ['Trap', 'R&B'] } });
    const now = (await call(`/beats/${b.id}`)).json;
    assert.equal(now.labels.find((l) => l.id === now.beat.artist.id).name, 'SZA'); assert.equal(now.beat.artist.source, 'manual');
  });

  await t.test('sharing', async () => {
    const pick = lib.beats.slice(0, 3).map((b) => b.id), hidden = lib.beats[5].id;
    const sh = (await call('/shares', { method: 'POST', body: { title: 'For Ana <3', ids: pick, downloads: false } })).json, P = `/p/${sh.slug}`, anon = { as: '' };
    const pub = await call(P, anon);
    assert.equal(pub.json.beats.length, 3); assert.equal(JSON.stringify(pub.json).includes('nova@example.com'), false);
    const st = await fetch(`${B}${P}/stream/${pick[0]}`, { headers: { range: 'bytes=0-99' } });
    assert.equal(st.status, 206); assert.equal((await st.arrayBuffer()).byteLength, 100);
    assert.equal((await call(`${P}/stream/${hidden}`, anon)).status, 404);
    assert.equal((await call(`/beats/${pick[0]}/stream`, anon)).status, 401);
    assert.equal((await call(`${P}/download/${pick[0]}`, anon)).status, 403); assert.equal((await call(`${P}/zip`, anon)).status, 403);
    await call(`${P}/event`, { method: 'POST', body: { beat: pick[0], kind: 'play', visitor: 'v1' }, ...anon });
    await call(`${P}/event`, { method: 'POST', body: { beat: pick[0], kind: 'like', visitor: 'v1' }, ...anon });
    await call(`${P}/event`, { method: 'POST', body: { beat: pick[0], kind: 'like', visitor: 'v1' }, ...anon });
    await call(`${P}/event`, { method: 'POST', body: { beat: pick[0], kind: 'play', visitor: 'me' } });
    assert.deepEqual((await call('/library')).json.shares[0].stats[pick[0]], { play: 1, like: 1, download: 0 });
    await call(`/shares/${sh.id}`, { method: 'PATCH', body: { downloads: true } });
    const zip = Buffer.from(await (await fetch(`${B}${P}/zip`)).arrayBuffer());
    assert.equal(zip.subarray(0, 2).toString(), 'PK'); assert.ok(zip.length > 3e6);
    const page = await (await fetch(`http://127.0.0.1:${PORT}/s/${sh.slug}`)).text();
    assert.equal(page.includes('Ana <3'), false);
    await call(`/shares/${sh.id}`, { method: 'PATCH', body: { active: false } });
    assert.equal((await call(P, anon)).status, 404); assert.equal((await call(`${P}/stream/${pick[0]}`, anon)).status, 404);
  });

  await t.test('accounts are walled off, delete can be undone', async () => {
    const o = (await call('/signup', { method: 'POST', as: '', body: { name: 'Other', email: 'o@example.com', password: 'longenough' } })).cookie, id = lib.beats[0].id;
    assert.equal((await call(`/beats/${id}/stream`, { as: o })).status, 404);
    assert.equal((await call('/beats/delete', { method: 'POST', as: o, body: { ids: [id] } })).json.n, 0);
    await call('/beats/delete', { method: 'POST', body: { ids: [id] } }); assert.equal((await call('/library')).json.beats.length, 99);
    await call('/beats/restore', { method: 'POST', body: { ids: [id] } }); assert.equal((await call('/library')).json.beats.length, 100);
  });
});
