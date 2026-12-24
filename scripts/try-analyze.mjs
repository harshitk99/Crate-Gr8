// node scripts/try-analyze.mjs <audio files...>  Prints what the analyser hears.
import { analyzeFile } from '../server/analyze.js';
await Promise.all(process.argv.slice(2).map(async (f) => {
  const t = Date.now();
  try { const r = await analyzeFile(f); console.log(f.split('/').pop().slice(0, 44).padEnd(45), String(r.bpm).padEnd(6), r.key.padEnd(9), Object.entries(r.features).map(([k, v]) => `${k} ${v.toFixed(2)}`).join('  '), `${Date.now() - t}ms`); }
  catch (e) { console.log(f.split('/').pop(), e.message); }
}));
