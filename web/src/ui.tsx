import { Check, Pause, Play, SkipBack, SkipForward, X } from 'lucide-react';
import { AnimatePresence, motion, useDragControls } from 'motion/react';
import { memo, useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { color, time } from './lib';
import { player, useFrame, usePlayer, type Track } from './player';

export const spring = { type: 'spring', bounce: 0, duration: 0.38 } as const;

function barsPath(peaks: number[], n: number) {
  let d = '';
  for (let i = 0; i < n; i++) {
    const a = Math.floor((i * peaks.length) / n), b = Math.max(a + 1, Math.floor(((i + 1) * peaks.length) / n));
    let m = 0; for (let k = a; k < b; k++) m = Math.max(m, peaks[k]);
    const h = Math.max(3, m * 0.46); d += `M${i + 0.5} ${50 - h}V${50 + h}`;
  }
  return d;
}
const Bars = memo(({ peaks, n }: { peaks: number[]; n: number }) => (
  <svg viewBox={`0 0 ${n} 100`} preserveAspectRatio="none" aria-hidden><path d={barsPath(peaks, n)} vectorEffect="non-scaling-stroke" /></svg>
));

/** Waveform that is also the scrubber: press anywhere to jump there, keep dragging to scrub. */
export const Wave = memo(function Wave({ track, list, bars = 72, slot }: { track: Track; list: () => Track[]; bars?: number; slot?: number | null }) {
  const { track: cur } = usePlayer(), on = cur?.id === track.id;
  const fill = useRef<HTMLDivElement>(null), box = useRef<HTMLDivElement>(null), drag = useRef(false);
  useFrame(() => { const p = player.progress(); if (fill.current) fill.current.style.clipPath = `inset(0 ${100 - p * 100}% 0 0)`; box.current?.setAttribute('aria-valuenow', String(Math.round(p * 100))); }, on);
  if (!track.peaks) return <div className="wave" />;
  const at = (e: React.PointerEvent) => { const r = box.current!.getBoundingClientRect(); return Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)); };
  return (
    <div ref={box} className="wave" role="slider" tabIndex={on ? 0 : -1} aria-label={`Position in ${track.title}`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={0} style={{ '--c': color(slot === undefined ? track.slot : slot) } as any}
      onPointerDown={(e) => { if (e.button) return; e.stopPropagation(); e.currentTarget.setPointerCapture(e.pointerId); drag.current = true; player.play(track, list(), at(e)); }}
      onPointerMove={(e) => drag.current && player.seek(at(e))} onPointerUp={() => (drag.current = false)} onPointerCancel={() => (drag.current = false)}
      onKeyDown={(e) => { const s = { ArrowRight: 5, ArrowLeft: -5 }[e.key]; if (s) { e.preventDefault(); e.stopPropagation(); player.nudge(s); } }}>
      <Bars peaks={track.peaks} n={bars} />
      {on && <div className="wave-fill" ref={fill}><Bars peaks={track.peaks} n={bars} /></div>}
    </div>
  );
});

const spokes = (peaks: number[]) => {
  let d = ''; const n = 44;
  for (let i = 0; i < n; i++) { const v = peaks[Math.floor((i * peaks.length) / n)] / 100, a = (i / n) * Math.PI * 2 - Math.PI / 2, r0 = 15, r1 = 18 + v * 22; d += `M${(50 + Math.cos(a) * r0).toFixed(1)} ${(50 + Math.sin(a) * r0).toFixed(1)}L${(50 + Math.cos(a) * r1).toFixed(1)} ${(50 + Math.sin(a) * r1).toFixed(1)}`; }
  return d;
};
/** Cover art drawn from the beat itself: its waveform wrapped into a ring, in its artist's colour. */
export const Art = memo(function Art({ track, list, size = 44 }: { track: Track; list?: () => Track[]; size?: number }) {
  const { track: cur, playing } = usePlayer(), on = cur?.id === track.id;
  const inner = <><svg viewBox="0 0 100 100" aria-hidden>{track.peaks && <path d={spokes(track.peaks)} />}</svg>{list && <span className="art-btn">{on && playing ? <Pause size={15} fill="currentColor" strokeWidth={0} /> : <Play size={15} fill="currentColor" strokeWidth={0} />}</span>}</>;
  const style = { '--c': color(track.slot), width: size, height: size } as any;
  return list ? <button className={`art${on ? ' on' : ''}`} style={style} aria-label={`${on && playing ? 'Pause' : 'Play'} ${track.title}`} onClick={(e) => { e.stopPropagation(); player.toggle(track, list()); }}>{inner}</button> : <div className="art" style={style}>{inner}</div>;
});

export function PlayerBar({ extra }: { extra?: (t: Track) => ReactNode }) {
  const { track, playing, error } = usePlayer(), clock = useRef<HTMLSpanElement>(null);
  useFrame(() => { if (clock.current) clock.current.textContent = time(player.now()); }, !!track);
  return (
    <AnimatePresence>
      {track && (
        <motion.section className="player glass" aria-label="Player" initial={{ y: 110, opacity: 0 }} animate={{ y: 0, opacity: 1 }} exit={{ y: 110, opacity: 0 }} transition={spring}>
          <Art track={track} size={44} />
          <div className="player-meta"><b>{track.title}</b><small>{error ? 'Couldn’t play this beat' : track.sub}</small></div>
          <div className="player-ctl">
            <button className="icon" aria-label="Previous" onClick={() => player.step(-1)}><SkipBack size={18} fill="currentColor" /></button>
            <button className="icon big" aria-label={playing ? 'Pause' : 'Play'} onClick={() => player.toggle()}>{playing ? <Pause size={20} fill="currentColor" strokeWidth={0} /> : <Play size={20} fill="currentColor" strokeWidth={0} />}</button>
            <button className="icon" aria-label="Next" onClick={() => player.step(1)}><SkipForward size={18} fill="currentColor" /></button>
          </div>
          <span className="clock" ref={clock}>0:00</span>
          <Wave track={track} list={() => [track]} bars={110} />
          <span className="clock">{time(track.duration)}</span>
          {extra?.(track)}
          <button className="icon player-x" aria-label="Close player" onClick={() => player.close()}><X size={17} /></button>
        </motion.section>
      )}
    </AnimatePresence>
  );
}

export function useKeys(enabled = true) {
  useEffect(() => {
    if (!enabled) return;
    const f = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement; if (t.closest('input,textarea,select,[role=dialog],[role=slider]') || e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === ' ' && !t.closest('button,a')) { e.preventDefault(); player.toggle(); }
      if (e.key === 'ArrowRight') player.nudge(5); if (e.key === 'ArrowLeft') player.nudge(-5);
      if (e.key === 'n') player.step(1); if (e.key === 'p') player.step(-1);
    };
    window.addEventListener('keydown', f); return () => window.removeEventListener('keydown', f);
  }, [enabled]);
}

/** Modal sheet. On phones it is a drawer you can flick away; it follows the finger and keeps its speed. */
export function Sheet({ open, onClose, title, children, footer, wide }: { open: boolean; onClose: () => void; title: string; children: ReactNode; footer?: ReactNode; wide?: boolean }) {
  const id = useId(), ref = useRef<HTMLDivElement>(null), drag = useDragControls(), small = matchMedia('(max-width: 640px)').matches;
  const close = useRef(onClose); close.current = onClose;
  useEffect(() => {
    if (!open) return;
    const before = document.activeElement as HTMLElement, el = ref.current!;
    (el.querySelector<HTMLElement>('[data-autofocus]') || el).focus({ preventScroll: true });
    const f = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { e.stopPropagation(); close.current(); }
      if (e.key === 'Tab') { const fs = [...el.querySelectorAll<HTMLElement>('button:not(:disabled),input,textarea,select,a[href]')].filter((x) => x.offsetParent); if (!fs.length) return; const a = fs[0], z = fs.at(-1)!; if (e.shiftKey && (document.activeElement === a || document.activeElement === el)) { e.preventDefault(); z.focus(); } else if (!e.shiftKey && document.activeElement === z) { e.preventDefault(); a.focus(); } }
    };
    document.addEventListener('keydown', f); document.documentElement.classList.add('locked');
    return () => { document.removeEventListener('keydown', f); document.documentElement.classList.remove('locked'); before?.focus?.({ preventScroll: true }); };
  }, [open]);
  const off = small ? { y: '100%' } : { opacity: 0, scale: 0.96, y: 10 };
  return createPortal(
    <AnimatePresence>
      {open && (
        <div className="sheet-wrap">
          <motion.div className="scrim" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onClick={onClose} />
          <motion.div ref={ref} tabIndex={-1} className={`sheet${wide ? ' wide' : ''}`} role="dialog" aria-modal aria-labelledby={id} initial={off} animate={{ y: 0, opacity: 1, scale: 1 }} exit={off} transition={spring}
            drag={small ? 'y' : false} dragListener={false} dragControls={drag} dragConstraints={{ top: 0, bottom: 0 }} dragElastic={{ top: 0.08, bottom: 1 }}
            onDragEnd={(_e, i) => { const landing = i.offset.y + ((i.velocity.y / 1000) * 0.998) / 0.002; if (landing > ref.current!.offsetHeight / 2) onClose(); }}>
            <header onPointerDown={(e) => small && drag.start(e)}><i className="grab" /><h2 id={id}>{title}</h2><button className="icon" aria-label="Close" onClick={onClose}><X size={18} /></button></header>
            <div className="sheet-body">{children}</div>
            {footer && <footer>{footer}</footer>}
          </motion.div>
        </div>
      )}
    </AnimatePresence>, document.body);
}

/** Popover that grows out of whatever opened it. */
export function Popover({ anchor, onClose, children, label }: { anchor: DOMRect; onClose: () => void; children: ReactNode; label: string }) {
  const ref = useRef<HTMLDivElement>(null), [pos, setPos] = useState({ left: 0, top: 0, origin: 'top left', ready: false });
  useLayoutEffect(() => {
    const w = ref.current!.offsetWidth, h = ref.current!.offsetHeight, up = anchor.bottom + h + 12 > innerHeight && anchor.top > h + 12;
    const left = Math.max(10, Math.min(innerWidth - w - 10, anchor.left - 8));
    setPos({ left, top: up ? anchor.top - h - 6 : Math.min(anchor.bottom + 6, Math.max(10, innerHeight - h - 10)), origin: `${anchor.left - left + 16}px ${up ? '100%' : '0%'}`, ready: true });
  }, [anchor]);
  useEffect(() => {
    const before = document.activeElement as HTMLElement; ref.current?.focus({ preventScroll: true });
    const k = (e: KeyboardEvent) => e.key === 'Escape' && onClose(), s = (e: Event) => !ref.current?.contains(e.target as Node) && onClose();
    document.addEventListener('keydown', k); document.addEventListener('pointerdown', s); document.addEventListener('scroll', s, true);
    return () => { document.removeEventListener('keydown', k); document.removeEventListener('pointerdown', s); document.removeEventListener('scroll', s, true); before?.focus?.({ preventScroll: true }); };
  }, []);
  return createPortal(<motion.div ref={ref} tabIndex={-1} role="dialog" aria-label={label} className="popover glass" style={{ left: pos.left, top: pos.top, transformOrigin: pos.origin }} initial={{ opacity: 0, scale: 0.9 }} animate={{ opacity: pos.ready ? 1 : 0, scale: 1 }} transition={{ ...spring, duration: 0.26 }}>{children}</motion.div>, document.body);
}

export const Toggle = ({ on, set, label, hint }: { on: boolean; set: (v: boolean) => void; label: string; hint?: string }) => (
  <label className="toggle"><span><b>{label}</b>{hint && <small>{hint}</small>}</span><input type="checkbox" role="switch" checked={on} onChange={(e) => set(e.target.checked)} /><i /></label>
);
export const Tick = ({ on, mixed, label, onClick }: { on: boolean; mixed?: boolean; label: string; onClick: (e: React.MouseEvent) => void }) => (
  <button className={`tick${on ? ' on' : ''}${mixed ? ' mixed' : ''}`} role="checkbox" aria-checked={mixed ? 'mixed' : on} aria-label={label} onClick={(e) => { e.stopPropagation(); onClick(e); }}><span>{on && <Check size={13} strokeWidth={3.2} />}</span></button>
);
export const Segmented = <T extends string>({ value, set, options, label }: { value: T; set: (v: T) => void; options: [T, string][]; label: string }) => {
  const id = useId();
  return <div className="seg" role="radiogroup" aria-label={label}>{options.map(([v, l]) => <button key={v} role="radio" aria-checked={v === value} onClick={() => set(v)}>{v === value && <motion.i layoutId={id} transition={spring} />}<span>{l}</span></button>)}</div>;
};
export const Logo = () => <span className="logo"><svg viewBox="0 0 22 22" aria-hidden><path d="M3 8.5v5M7 5v12M11 8v6M15 3v16M19 8.5v5" /></svg>Crate</span>;
