import { createContext, useContext } from 'react';

export type Verdict = { id: string | null; source: string | null; conf: number | null; why: string | null; scores: { name: string; p: number }[] | null; unsure: boolean };
export type Beat = { id: string; title: string; filename: string; path: string; ext: string; size: number; date: string; dateSource: string; status: string; error: string | null; duration: number; bpm: number; key: string; peaks: number[] | null; createdAt: number; artist: Verdict; genre: Verdict };
export type Label = { id: string; kind: 'artist' | 'genre'; name: string; slot: number | null; active: boolean; base: string | null };
export type Stats = { play: number; like: number; download: number };
export type Share = { id: string; slug: string; title: string; note: string; downloads: boolean; active: boolean; createdAt: number; beats: string[]; stats: Record<string, Stats> };
export type User = { id: string; email: string; name: string; contact: string; onboarded: boolean };
export type Library = { beats: Beat[]; labels: Label[]; shares: Share[] };
export type Catalog = { artists: { name: string; genres: string[] }[]; genres: string[]; starters: string[] };

export async function api<T = any>(path: string, method = 'GET', body?: unknown): Promise<T> {
  let r: Response;
  try { r = await fetch('/api' + path, { method, headers: body ? { 'content-type': 'application/json' } : undefined, body: body ? JSON.stringify(body) : undefined }); }
  catch { throw new Error('Can’t reach the server. Check your connection.'); }
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(j.error || 'Something went wrong.'), { status: r.status });
  return j;
}

export const color = (slot: number | null | undefined) => (slot ? `var(--c${slot})` : 'var(--c0)');
export const time = (s: number) => (Number.isFinite(s) ? `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}` : '0:00');
export const total = (s: number) => { const m = Math.round(s / 60); return m < 1 ? 'under a minute' : m < 60 ? `${m} min` : `${Math.floor(m / 60)} hr ${m % 60} min`; };
export const plural = (n: number, w: string) => `${n.toLocaleString()} ${w}${n === 1 ? '' : 's'}`;
export const keyShort = (k: string) => k?.replace(' minor', 'm').replace(' major', '');
export const monthName = (ym: string, o: Intl.DateTimeFormatOptions = { month: 'long', year: 'numeric' }) => new Intl.DateTimeFormat(undefined, { ...o, timeZone: 'UTC' }).format(new Date(ym.slice(0, 7) + '-01T00:00:00Z'));
export const isLocal = (u: string) => /^https?:\/\/(localhost|127\.|0\.0\.0\.0|\[::1\])/.test(u);

export const Toasts = createContext<(text: string, undo?: () => void) => void>(() => {});
export const useToast = () => useContext(Toasts);

export async function copy(text: string) {
  try { await navigator.clipboard.writeText(text); return true; } catch {
    const t = document.createElement('textarea'); t.value = text; t.style.cssText = 'position:fixed;opacity:0'; document.body.append(t); t.select();
    const ok = document.execCommand('copy'); t.remove(); return ok;
  }
}
