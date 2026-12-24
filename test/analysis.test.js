import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { NOTES, render, rng } from '../scripts/synth.mjs';
import { Worker } from 'node:worker_threads';
import { analyzeFile } from '../server/analyze.js';

const inWorker = (input) => new Promise((ok, no) => {
  const w = new Worker(new URL('../server/analyze.js', import.meta.url), { workerData: { input } });
  w.once('message', (m) => (m.ok ? ok(m.ok) : no(new Error(m.error)))); w.once('error', no);
});

test('hears tempo and key of 24 beats with known answers', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'crate-')), r = rng(7);
  const R = { synthwave: [98, 122], trap: [130, 156], rnb: [80, 100] };
  let tempo = 0, key = 0, related = 0; const log = [];
  const jobs = Array.from({ length: 24 }, (_, i) => ({ i, u: r() }));
  const lane = async () => { for (let j; (j = jobs.shift());) {
    const { i, u } = j, style = Object.keys(R)[i % 3], [lo, hi] = R[style], bpm = Math.round(lo + u * (hi - lo)), minor = i % 4 !== 0;
    const f = join(dir, `${i}.wav`);
    writeFileSync(f, render({ style, bpm, root: i % 12, minor, seed: i + 1 }));
    const a = await inWorker(f), want = `${NOTES[i % 12]} ${minor ? 'minor' : 'major'}`;
    const okT = [1, 2, 0.5].some((m) => Math.abs(a.bpm * m - bpm) < 1);
    tempo += okT; key += a.key === want;
    const rel = `${NOTES[(i % 12 + (minor ? 3 : 9)) % 12]} ${minor ? 'major' : 'minor'}`;
    related += a.key === rel;
    log.push(`${style.padEnd(9)} ${bpm}->${a.bpm} ${want}->${a.key} ${Object.values(a.features).map((v) => v.toFixed(2)).join(' ')}`);
  } };
  await Promise.all([lane(), lane(), lane()]);
  rmSync(dir, { recursive: true });
  console.log(log.join('\n')); console.log({ tempo, key, related });
  assert.ok(tempo >= 22, `tempo ${tempo}/24`); assert.ok(key + related >= 20, `key ${key}+${related}/24`);
});

test('rejects files that only pretend to be audio', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'crate-')), f = join(dir, 'x.mp3');
  writeFileSync(f, '#EXTM3U\n#EXTINF:1,\nfile:///etc/passwd\n');
  await assert.rejects(analyzeFile(f));
  rmSync(dir, { recursive: true });
});
