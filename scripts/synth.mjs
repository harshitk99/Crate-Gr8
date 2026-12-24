// Tiny beat synthesiser: test audio whose tempo, key and style are known exactly.
const SR = 32000;
const hzOf = (m) => 440 * 2 ** ((m - 69) / 12);
export const NOTES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

export function rng(seed) { let a = seed >>> 0; return () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

export function render({ style, bpm, root = 0, minor = true, seconds = 30, seed = 1 }) {
  const n = Math.floor(seconds * SR), x = new Float32Array(n), r = rng(seed), beat = 60 / bpm;
  const add = (t, len, fn) => { const s = Math.floor(t * SR), e = Math.min(n, s + Math.floor(len * SR)); for (let i = Math.max(0, s); i < e; i++) x[i] += fn((i - s) / SR); };
  const kick = (t, g = 0.9) => add(t, 0.3, (u) => g * Math.exp(-u * 12) * Math.sin(2 * Math.PI * (48 * u + 12 * (1 - Math.exp(-u * 30)))));
  const noise = (t, len, g, dec, hp) => { let p = 0; add(t, len, (u) => { const w = r() * 2 - 1, y = hp ? w - p : (w + p) / 2; p = w; return g * y * Math.exp(-u * dec); }); };
  const snare = (t, g = 0.4) => { noise(t, 0.2, g, 20, true); add(t, 0.15, (u) => g * Math.exp(-u * 25) * Math.sin(2 * Math.PI * 190 * u)); };
  const tone = (t, len, m, g, harm, att = 0.01, tail = 4) => { const f = hzOf(m); add(t, len, (u) => { let v = 0; for (let h = 1; h <= harm; h++) v += Math.sin(2 * Math.PI * f * h * u) / h; return g * v * Math.min(1, u / att, (len - u) / 0.02) * Math.exp((-u / len) * tail); }); };
  const sc = minor ? [0, 2, 3, 5, 7, 8, 10] : [0, 2, 4, 5, 7, 9, 11];
  const deg = (d, o) => 12 * o + root + sc[((d % 7) + 7) % 7] + 12 * Math.floor(d / 7);
  const prog = [[0, 5, 3, 4], [0, 3, 5, 4], [0, 5, 2, 4]][Math.floor(r() * 3)];
  const bars = Math.ceil(seconds / (beat * 4));
  for (let b = 0; b < bars; b++) {
    const t0 = b * beat * 4, c = prog[Math.floor(b / 2) % 4], q = (k) => t0 + k * beat;
    if (style === 'synthwave') {
      for (let k = 0; k < 4; k++) { kick(q(k), 0.5); if (k % 2) snare(q(k), 0.35); noise(q(k + 0.5), 0.05, 0.12, 60, true); }
      for (let k = 0; k < 8; k++) tone(q(k / 2), beat / 2, deg(c, 3), 0.11, 10, 0.005, 2);
      for (let k = 0; k < 16; k++) tone(q(k / 4), beat / 3, deg(c + [0, 2, 4, 7][k % 4], 6), 0.09, 9, 0.004, 3);
      for (const d of [0, 2, 4]) tone(t0, beat * 4, deg(c + d, 5), 0.06, 9, 0.1, 0.3);
    } else if (style === 'trap') {
      kick(q(0)); kick(q(2.5), 0.8); if (r() > 0.5) kick(q(1.75), 0.7); snare(q(2), 0.45);
      tone(q(0), beat * 2.3, deg(c, 2), 0.75, 2, 0.005, 1.5); tone(q(2.5), beat * 1.4, deg(c, 2), 0.7, 2, 0.005, 1.5);
      for (let k = 0; k < 16; k++) noise(q(k / 4), 0.04, 0.09, 80, true);
      if (b % 2) for (let k = 0; k < 6; k++) noise(q(3 + k / 6), 0.03, 0.08, 90, true);
      for (let k = 0; k < 8; k++) if (r() > 0.35) tone(q(k / 2), beat, deg(c + [0, 2, 4, 2, 7, 4, 2, 4][k], 5), 0.06, 2, 0.005, 4);
    } else {
      kick(q(0), 0.6); kick(q(2.5), 0.45); snare(q(1), 0.1); snare(q(3), 0.1);
      for (let k = 0; k < 8; k++) noise(q(k / 2), 0.04, 0.03, 70, true);
      tone(q(0), beat * 3.6, deg(c, 2), 0.35, 1, 0.02, 0.8);
      for (const d of [0, 2, 4, 6]) tone(t0, beat * 4, deg(c + d, 5), 0.07, 2, 0.3, 0.4);
      if (r() > 0.4) tone(q(1.5), beat * 2, deg(c + 4, 6), 0.04, 1, 0.05, 2);
    }
  }
  let mx = 0; for (const v of x) mx = Math.max(mx, Math.abs(v));
  const buf = Buffer.alloc(44 + n * 2);
  buf.write('RIFF', 0); buf.writeUInt32LE(36 + n * 2, 4); buf.write('WAVEfmt ', 8); buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20); buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(SR, 24); buf.writeUInt32LE(SR * 2, 28); buf.writeUInt16LE(2, 32); buf.writeUInt16LE(16, 34); buf.write('data', 36); buf.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) buf.writeInt16LE(Math.round((x[i] / mx) * 0.9 * 32767), 44 + i * 2);
  return buf;
}
