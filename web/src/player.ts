import { useEffect, useRef, useSyncExternalStore } from 'react';

export type Track = { id: string; title: string; src: string; sub: string; slot: number | null; peaks: number[] | null; duration: number };
type State = { track: Track | null; playing: boolean; loading: boolean; error: boolean };

const el = new Audio(); el.preload = 'auto';
let state: State = { track: null, playing: false, loading: false, error: false };
let queue: Track[] = [];
let heard = '', onHeard: ((id: string) => void) | null = null;
const subs = new Set<() => void>();
const set = (p: Partial<State>) => { state = { ...state, ...p }; subs.forEach((f) => f()); };

el.onplay = () => set({ playing: true }); el.onpause = () => set({ playing: false });
el.onwaiting = () => set({ loading: true }); el.onplaying = () => set({ loading: false, error: false });
el.onerror = () => el.src && state.track && set({ loading: false, playing: false, error: true });
el.onended = () => player.step(1);
el.ontimeupdate = () => { if (state.track && heard !== state.track.id && el.currentTime > 3) { heard = state.track.id; onHeard?.(heard); } };

export const player = {
  /** A listen counts after three seconds, not on a stray tap. */
  onHeard(f: typeof onHeard) { onHeard = f; },
  play(t: Track, list: Track[], at?: number) {
    queue = list;
    if (state.track?.id !== t.id || state.error) {
      heard = ''; el.src = t.src; set({ track: t, loading: true, error: false });
      if ('mediaSession' in navigator) {
        navigator.mediaSession.metadata = new MediaMetadata({ title: t.title, artist: t.sub });
        navigator.mediaSession.setActionHandler('nexttrack', () => player.step(1)); navigator.mediaSession.setActionHandler('previoustrack', () => player.step(-1));
      }
    }
    if (at !== undefined) player.seek(at);
    el.play().catch(() => {});
  },
  toggle(t?: Track, list?: Track[]) { if (t && state.track?.id !== t.id) return player.play(t, list || [t]); if (el.paused) el.play().catch(() => {}); else el.pause(); },
  seek(p: number) { const d = el.duration || state.track?.duration || 0; if (d) el.currentTime = Math.max(0, Math.min(d - 0.05, p * d)); },
  nudge(s: number) { el.currentTime = Math.max(0, el.currentTime + s); },
  step(n: number) {
    if (n < 0 && el.currentTime > 3) { el.currentTime = 0; return; }
    const i = queue.findIndex((q) => q.id === state.track?.id), next = queue[i + n];
    if (next) player.play(next, queue); else if (n > 0) { el.pause(); el.currentTime = 0; }
  },
  close() { el.pause(); el.removeAttribute('src'); set({ track: null, playing: false }); },
  progress: () => { const d = el.duration || state.track?.duration || 1; return el.currentTime / d; },
  now: () => el.currentTime,
};
export const usePlayer = () => useSyncExternalStore((f) => { subs.add(f); return () => subs.delete(f); }, () => state);

/** Runs on every display frame while mounted, without re-rendering React. */
export function useFrame(fn: () => void, on: boolean) {
  const ref = useRef(fn); ref.current = fn;
  useEffect(() => { if (!on) return; let id = 0; const loop = () => { ref.current(); id = requestAnimationFrame(loop); }; loop(); return () => cancelAnimationFrame(id); }, [on]);
}
