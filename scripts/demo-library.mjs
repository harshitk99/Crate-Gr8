// npm run demo -- <folder>   Writes 100 synthetic beats in nested folders so you can try the app.
import { mkdirSync, utimesSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { availableParallelism } from 'node:os';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { NOTES, render, rng } from './synth.mjs';

const WORDS = 'Midnight,Neon Rain,Mirage,Velvet,Afterglow,Sirens,Ghost Town,Orbit,Cold Hours,Runaway,Glass,Highway 9,Paranoia,Moonlit,Undertow,Voltage,Sahara,Redline,Echoes,Static,Halo,Vertigo,Nightfall,Ashes,Satellite,Lowlight,Mercury,Phantom,Horizon,Embers,Nocturne,Cascade,Drift,Eclipse,Tundra,Fever,Solace,Riptide,Obsidian,Haze'.split(',');
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

export function plan() {
  const r = rng(42), out = [], end = new Date(); let w = 0;
  const kinds = [['The Weeknd', 'Weeknd', 'synthwave', 30, [98, 121]], ['Travis Scott', 'Travis Scott', 'trap', 40, [131, 155]], ['Drake', 'Drake', 'rnb', 30, [80, 102]]];
  for (const [artist, short, style, count, [lo, hi]] of kinds) for (let i = 0; i < count; i++) {
    const back = Math.floor(r() ** 1.4 * 9) + 1, d = new Date(Date.UTC(end.getUTCFullYear(), end.getUTCMonth() - back, 1 + Math.floor(r() * 27)));
    const y = d.getUTCFullYear(), mo = MONTHS[d.getUTCMonth()], bpm = Math.round(lo + r() * (hi - lo)), root = Math.floor(r() * 12), minor = r() < 0.85, word = WORDS[w++ % WORDS.length], hint = i % 5;
    const key = `${NOTES[root]}${minor ? 'm' : ''}`;
    const path = hint < 2 ? `${y}/${mo}/untitled ${String(out.length + 1).padStart(3, '0')}.wav`
      : hint === 2 ? `Type beats/[FREE] ${short} Type Beat - ${word} ${bpm}bpm ${key}.wav` : hint === 3 ? `${short} beats/${mo} ${y}/${word}.wav` : `${y}/${mo}/${word} (${short} type beat).wav`;
    out.push({ path, artist, style, bpm, root, minor, seed: out.length + 1, mtime: d.getTime(), named: hint >= 2 });
  }
  return out;
}
export async function build(dir, seconds = 20) {
  const jobs = plan(), n = Math.max(1, Math.min(4, availableParallelism() - 1));
  await Promise.all(Array.from({ length: n }, (_, i) => new Promise((ok, no) => { const w = new Worker(new URL(import.meta.url), { workerData: { demo: true, dir, seconds, i, n } }); w.once('error', no); w.once('exit', ok); })));
  return jobs;
}
if (!isMainThread && workerData?.demo) {
  const { dir, seconds, i, n } = workerData;
  plan().forEach((j, k) => { if (k % n !== i) return; const f = join(dir, j.path); mkdirSync(dirname(f), { recursive: true }); writeFileSync(f, render({ ...j, seconds })); utimesSync(f, j.mtime / 1000, j.mtime / 1000); });
  parentPort.postMessage('done');
} else if (isMainThread && process.argv[1]?.endsWith('demo-library.mjs')) {
  const dir = process.argv[2] || 'demo-beats'; await build(dir); console.log(`100 demo beats written to ${dir}`);
}
