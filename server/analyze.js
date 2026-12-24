// Audio analysis: tempo, key, waveform and the sound features the classifier compares.
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { parentPort, workerData } from 'node:worker_threads';

const SR = 22050;
let ffmpegPath = process.env.FFMPEG_PATH;
if (!ffmpegPath) {
  try { const p = createRequire(import.meta.url)('ffmpeg-static'); if (p && existsSync(p)) ffmpegPath = p; } catch { /* optional */ }
  ffmpegPath ||= 'ffmpeg';
}
// Uploaded files are untrusted: only plain audio containers, only local files.
const SAFE = ['-nostdin', '-hide_banner', '-protocol_whitelist', 'file,pipe', '-format_whitelist', 'mp3,wav,w64,aiff,flac,mov,ogg,aac'];

function ffmpeg(args, timeout) {
  return new Promise((resolve, reject) => {
    const c = spawn(ffmpegPath, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    const out = []; let err = '';
    const timer = setTimeout(() => c.kill('SIGKILL'), timeout);
    c.stdout.on('data', (d) => out.push(d));
    c.stderr.on('data', (d) => { if (err.length < 60000) err += d; });
    c.on('error', (e) => { clearTimeout(timer); reject(e.code === 'ENOENT' ? new Error('ffmpeg is not installed') : e); });
    c.on('close', (code) => { clearTimeout(timer); code === 0 ? resolve({ out: Buffer.concat(out), err }) : reject(new Error('This file could not be read as audio')); });
  });
}

function makeFFT(n) {
  const cos = new Float64Array(n / 2), sin = new Float64Array(n / 2), rev = new Uint32Array(n), win = new Float64Array(n);
  const bits = Math.log2(n);
  for (let i = 0; i < n / 2; i++) { cos[i] = Math.cos((2 * Math.PI * i) / n); sin[i] = Math.sin((2 * Math.PI * i) / n); }
  for (let i = 0; i < n; i++) {
    let r = 0; for (let b = 0; b < bits; b++) r |= ((i >> b) & 1) << (bits - 1 - b);
    rev[i] = r; win[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / n);
  }
  const re = new Float64Array(n), im = new Float64Array(n), mag = new Float64Array(n / 2);
  return (x, off) => {
    for (let i = 0; i < n; i++) { re[rev[i]] = (x[off + i] || 0) * win[i]; }
    im.fill(0);
    for (let size = 2; size <= n; size *= 2) {
      const half = size / 2, step = n / size;
      for (let i = 0; i < n; i += size) for (let j = 0, k = 0; j < half; j++, k += step) {
        const a = i + j, b = a + half;
        const tr = re[b] * cos[k] + im[b] * sin[k], ti = im[b] * cos[k] - re[b] * sin[k];
        re[b] = re[a] - tr; im[b] = im[a] - ti; re[a] += tr; im[a] += ti;
      }
    }
    for (let i = 0; i < n / 2; i++) mag[i] = Math.hypot(re[i], im[i]);
    return mag;
  };
}

const clamp = (x) => Math.max(0, Math.min(1, x));
const mean = (a) => a.reduce((s, x) => s + x, 0) / (a.length || 1);

export function measure(all) {
  let from = 0, x = all;
  const span = 80 * SR;
  if (all.length > span) { from = Math.floor(Math.min(all.length * 0.15, all.length - span)); x = all.subarray(from, from + span); }
  let peak = 0; for (let i = 0; i < x.length; i++) peak = Math.max(peak, Math.abs(x[i]));
  if (x.length < SR * 2 || peak < 1e-4) throw new Error('This file is silent or too short to analyse');

  const N = 1024, HOP = 256, fps = SR / HOP, fft = makeFFT(N), hz = SR / N;
  const edges = []; for (let i = 0; i <= 24; i++) edges.push(Math.round((30 * (10500 / 30) ** (i / 24)) / hz));
  const bands = []; for (let i = 0; i < 24; i++) { const a = Math.max(1, edges[i]), b = Math.max(a + 1, edges[i + 1]); if (!bands.length || a >= bands.at(-1)[1]) bands.push([a, b]); }
  const frames = Math.max(1, Math.floor((x.length - N) / HOP));
  const onset = new Float64Array(frames), high = new Float64Array(frames);
  let prev = new Float64Array(bands.length);
  let low = 0, total = 0, top = 0;
  for (let f = 0; f < frames; f++) {
    const m = fft(x, f * HOP);
    for (let k = 1; k < N / 2; k++) { const e = m[k] * m[k], h = k * hz; total += e; if (h < 130) low += e; if (h > 3000) top += e; }
    const cur = new Float64Array(bands.length);
    let flux = 0;
    for (let b = 0; b < bands.length; b++) {
      let s = 0; for (let k = bands[b][0]; k < bands[b][1]; k++) s += m[k];
      cur[b] = Math.log1p((20 * s) / (bands[b][1] - bands[b][0]) / peak);
      const d = f ? Math.max(0, cur[b] - prev[b]) : 0;
      flux += d;
      if (bands[b][0] * hz > 5000) high[f] += d;
    }
    onset[f] = flux / bands.length; prev = cur;
  }

  /* tempo: autocorrelation proposes, a fine Fourier comb over the whole window decides */
  const env = new Float64Array(frames), w = Math.round(fps / 2);
  { let s = 0; const q = [];
    for (let i = 0; i < frames; i++) { s += onset[i]; q.push(onset[i]); if (q.length > w) s -= q.shift(); env[i] = Math.max(0, onset[i] - s / q.length); } }
  const ac = (lag) => { const l = Math.floor(lag), t = lag - l; let s = 0; const n = frames - l - 1; if (n < fps) return 0; for (let i = 0; i < n; i++) s += env[i] * (env[i + l] * (1 - t) + env[i + l + 1] * t); return s / n; };
  const cands = [];
  for (let b = 62; b <= 185; b += 0.5) {
    const lag = (60 * fps) / b;
    const s = (ac(lag) + 0.6 * ac(lag * 2) + 0.5 * ac(lag * 4) + 0.3 * ac(lag / 2)) * Math.exp(-0.5 * (Math.log2(b / 122) / 0.75) ** 2);
    cands.push([b, s]);
  }
  cands.sort((p, q) => q[1] - p[1]);
  const comb = (b) => { let s = 0; for (const h of [1, 2, 4]) { const wv = (2 * Math.PI * h * b) / 60 / fps; let re = 0, im = 0; for (let i = 0; i < frames; i++) { if (!env[i]) continue; re += env[i] * Math.cos(wv * i); im += env[i] * Math.sin(wv * i); } s += Math.hypot(re, im); } return s; };
  const near = (c) => { let s = 0; for (let b = c - 1; b <= c + 1; b += 0.2) s = Math.max(s, comb(b)); return s; };
  // Dotted patterns can make 2/3 of the tempo look right; the 16th-note grid settles it.
  let guess = cands[0][0], strength = near(guess) * 1.2;
  for (const alt of [guess * 1.5, guess / 1.5]) if (alt >= 62 && alt <= 185) { const s = near(alt); if (s > strength) { strength = s; guess = alt; } }
  let bpm = guess, best = -1;
  for (let b = guess - 1.5; b <= guess + 1.5; b += 0.05) { const s = comb(b); if (s > best) { best = s; bpm = b; } }
  bpm = Math.abs(bpm - Math.round(bpm)) < 0.2 ? Math.round(bpm) : Math.round(bpm * 10) / 10;

  /* key: tuned chroma against KeyFinder-style profiles */
  const KN = 8192, kfft = makeFFT(KN), khz = SR / KN, peaks = [];
  for (let o = 0; o + KN <= x.length; o += KN) {
    const m = kfft(x, o);
    let mx = 0; for (let k = 12; k < 800; k++) mx = Math.max(mx, m[k]);
    for (let k = Math.ceil(50 / khz); k < 1900 / khz; k++) {
      if (m[k] <= m[k - 1] || m[k] < m[k + 1] || m[k] < mx * 0.02) continue;
      const d = (0.5 * (m[k - 1] - m[k + 1])) / (m[k - 1] - 2 * m[k] + m[k + 1] || 1);
      peaks.push([69 + 12 * Math.log2(((k + d) * khz) / 440), Math.sqrt(m[k] / (mx || 1))]);
    }
  }
  let tr = 0, ti = 0; for (const [n, v] of peaks) { tr += v * Math.cos(2 * Math.PI * n); ti += v * Math.sin(2 * Math.PI * n); }
  const tune = Math.atan2(ti, tr) / (2 * Math.PI), chroma = new Float64Array(12);
  for (const [n, v] of peaks) { const r = Math.round(n - tune); if (Math.abs(n - tune - r) < 0.35) chroma[((r % 12) + 12) % 12] += v; }
  const MAJ = [6.6, 2, 3.5, 2.3, 4.6, 4, 2.5, 5.2, 2.4, 3.7, 2.3, 3.4], MIN = [6.5, 2.7, 3.5, 5.4, 2.6, 3.5, 2.5, 5.2, 4, 2.7, 4.3, 3.2];
  const corr = (prof, root) => { const ma = mean(chroma), mb = mean(prof); let n = 0, a = 0, b = 0; for (let i = 0; i < 12; i++) { const u = chroma[(i + root) % 12] - ma, v = prof[i] - mb; n += u * v; a += u * u; b += v * v; } return n / (Math.sqrt(a * b) || 1); };
  const NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
  let key = null, bMaj = -1, bMin = -1;
  for (let r = 0; r < 12; r++) { const M = corr(MAJ, r), m = corr(MIN, r); if (Math.max(M, m) > Math.max(bMaj, bMin)) key = `${NAMES[r]} ${M > m ? 'major' : 'minor'}`; bMaj = Math.max(bMaj, M); bMin = Math.max(bMin, m); }

  /* hats: onset rate above 5 kHz */
  let hits = 0, last = -10; const hs = [...high].sort((p, q) => p - q), thr = Math.max(0.25, hs[Math.floor(hs.length * 0.98)] * 0.3);
  for (let i = 1; i < frames - 1; i++) if (high[i] > thr && high[i] >= high[i - 1] && high[i] > high[i + 1] && i - last > fps * 0.05) { hits++; last = i; }
  const db = (r) => 10 * Math.log10(r + 1e-7);
  const m = mean(onset), sd = Math.sqrt(mean(onset.map((v) => (v - m) ** 2)));
  const features = {
    bass: clamp(1.02 + 0.115 * db(low / total)),
    bright: clamp((db(top / total) + 32) / 26),
    hats: clamp(hits / (frames / fps) / 12),
    punch: clamp(sd / (m + 0.01) / 3),
    minor: clamp(0.5 + (bMin - bMaj) * 2.5),
  };

  return { bpm, key, features };
}

export function waveform(x, bars = 160) {
  const size = x.length / bars, out = [];
  for (let b = 0; b < bars; b++) { let s = 0, n = 0; for (let i = Math.floor(b * size); i < (b + 1) * size && i < x.length; i += 3) { s += x[i] * x[i]; n++; } out.push(Math.sqrt(s / (n || 1))); }
  const mx = Math.max(...out) || 1;
  return out.map((v) => Math.round(100 * (v / mx) ** 0.8));
}

export async function analyzeFile(input, previewPath) {
  const [pcm, meta] = await Promise.all([
    ffmpeg([...SAFE, '-i', input, '-map', '0:a:0', '-ac', '1', '-ar', String(SR), '-t', '900', '-f', 'f32le', 'pipe:1',
      ...(previewPath ? ['-map', '0:a:0', '-ac', '2', '-ar', '44100', '-c:a', 'libmp3lame', '-b:a', '160k', '-map_metadata', '-1', '-f', 'mp3', '-y', previewPath] : [])], 240000),
    ffmpeg([...SAFE, '-i', input, '-f', 'ffmetadata', 'pipe:1'], 30000).catch(() => ({ out: Buffer.alloc(0) })),
  ]);
  const tags = {};
  for (const line of meta.out.toString('utf8').split('\n')) { const i = line.indexOf('='); if (i > 0 && !line.startsWith(';')) tags[line.slice(0, i).toLowerCase()] = line.slice(i + 1).slice(0, 300); }
  const x = new Float32Array(pcm.out.buffer.slice(pcm.out.byteOffset, pcm.out.byteOffset + (pcm.out.length & ~3)));
  const d = /Duration: (\d+):(\d+):([\d.]+)/.exec(pcm.err);
  const duration = d ? +d[1] * 3600 + +d[2] * 60 + +d[3] : x.length / SR;
  return { ...measure(x), peaks: waveform(x), tags, duration };
}

if (parentPort && workerData?.input) {
  analyzeFile(workerData.input, workerData.preview).then((r) => parentPort.postMessage({ ok: r }), (e) => parentPort.postMessage({ error: e.message }));
}
