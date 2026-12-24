import { Download, Heart, Pause, Play } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { api, color, keyShort, plural, time, total } from './lib';
import { player, usePlayer, type Track } from './player';
import { Art, Logo, PlayerBar, useKeys, Wave } from './ui';

type PB = { id: string; title: string; duration: number; bpm: number; key: string; peaks: number[]; artist: string | null; slot: number | null; genre: string | null; ext: string };
type Pub = { title: string; note: string; downloads: boolean; producer: string; contact: string; owner: boolean; beats: PB[] };

const store = { get: (k: string) => { try { return localStorage.getItem(k); } catch { return null; } }, set: (k: string, v: string) => { try { localStorage.setItem(k, v); } catch { /* private mode */ } } };
const visitor = store.get('crate-v') || (() => { const v = Math.random().toString(36).slice(2) + Date.now().toString(36); store.set('crate-v', v); return v; })();
const contactHref = (c: string) => (/^https?:\/\//i.test(c) ? c : /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(c) ? `mailto:${c}` : null);

export function SharePage({ slug }: { slug: string }) {
  const [d, setD] = useState<Pub | null>(null), [err, setErr] = useState(''), [likes, setLikes] = useState<string[]>(() => JSON.parse(store.get(`likes-${slug}`) || '[]')), [only, setOnly] = useState(false);
  const { track, playing } = usePlayer(); useKeys();
  const send = (beat: string, kind: string) => api(`/p/${slug}/event`, 'POST', { beat, kind, visitor }).catch(() => {});
  useEffect(() => { api(`/p/${slug}`).then(setD, (e) => setErr(e.message)); player.onHeard((id) => send(id, 'play')); return () => player.onHeard(null); }, [slug]);
  const tracks = useMemo(() => (d?.beats || []).map((b): Track => ({ id: b.id, title: b.title, src: `/api/p/${slug}/stream/${b.id}`, sub: `${Math.round(b.bpm)} BPM · ${keyShort(b.key)}`, slot: b.slot, peaks: b.peaks, duration: b.duration })), [d, slug]);
  if (err) return <main className="gone"><Logo /><h1>{err}</h1><p>Ask whoever sent it for a new link.</p></main>;
  if (!d) return null;
  const like = (id: string) => { const on = likes.includes(id), n = on ? likes.filter((x) => x !== id) : [...likes, id]; setLikes(n); store.set(`likes-${slug}`, JSON.stringify(n)); send(id, on ? 'unlike' : 'like'); };
  const shown = d.beats.map((b, i) => ({ b, t: tracks[i] })).filter(({ b }) => !only || likes.includes(b.id)), list = () => shown.map((s) => s.t);
  const artists = [...new Map(d.beats.filter((b) => b.artist).map((b) => [b.artist!, b.slot]))], href = contactHref(d.contact), liked = d.beats.filter((b) => likes.includes(b.id)).length;
  return (
    <main className="pub">
      {d.owner && <div className="owner-note">This is what people see. Your own listens aren’t counted. <a href="/">Back to your library</a></div>}
      <header className="pub-head">
        <p className="by">{d.producer} sent you</p>
        <h1>{d.title}</h1>
        {d.note && <p className="note">{d.note}</p>}
        <p className="meta">{plural(d.beats.length, 'beat')}, {total(d.beats.reduce((s, b) => s + b.duration, 0))}{artists.length > 1 && artists.length <= 8 && artists.map(([n, s]) => <span key={n} className="key"><i style={{ background: color(s) }} />{n}</span>)}</p>
        <div className="acts">
          <button className="btn primary" disabled={!tracks.length} onClick={() => (track ? player.toggle() : player.play(tracks[0], tracks))}>{playing ? <Pause size={16} fill="currentColor" strokeWidth={0} /> : <Play size={16} fill="currentColor" strokeWidth={0} />}{playing ? 'Pause' : track ? 'Resume' : 'Play all'}</button>
          {d.downloads && d.beats.length > 0 && <a className="btn" href={`/api/p/${slug}/zip?v=${visitor}`}><Download size={16} />Download all</a>}
          {d.contact && (href ? <a className="btn" href={href} target="_blank" rel="noopener noreferrer">Contact {d.producer}</a> : <span className="contact">{d.contact}</span>)}
        </div>
      </header>
      {tracks.length > 1 && <div className="reel" aria-hidden>{tracks.slice(0, 40).map((t) => <div key={t.id} className={track?.id === t.id ? 'on' : ''} title={t.title}><Wave track={t} list={() => tracks} bars={Math.max(6, Math.round(150 / Math.min(40, tracks.length)))} /></div>)}</div>}
      {liked > 0 && <div className="pub-filter"><button className={`chip${only ? ' on' : ''}`} aria-pressed={only} onClick={() => setOnly(!only)}><Heart size={14} fill="currentColor" />{plural(liked, 'favourite')}</button></div>}
      <ul className="rows pub-rows">
        {shown.map(({ b, t }) => (
          <li key={b.id} className={`row${track?.id === b.id ? ' playing' : ''}`} onClick={() => player.toggle(t, list())}>
            <Art track={t} list={list} size={48} />
            <div className="row-main"><b>{b.title}</b><small>{[b.artist && `${b.artist} type`, b.genre].filter(Boolean).join(' · ')}<em className="only-s">{Math.round(b.bpm)} BPM · {keyShort(b.key)}</em></small></div>
            <Wave track={t} list={list} />
            <span className="num">{Math.round(b.bpm)}<small> BPM</small></span><span className="num">{keyShort(b.key)}</span><span className="num dur">{time(b.duration)}</span>
            <span className="row-acts">
              <button className={`icon heart${likes.includes(b.id) ? ' on' : ''}`} aria-pressed={likes.includes(b.id)} aria-label={`Favourite ${b.title}`} title={`${d.producer} can see how many favourites each beat gets`} onClick={(e) => { e.stopPropagation(); like(b.id); }}><Heart size={18} fill={likes.includes(b.id) ? 'currentColor' : 'none'} /></button>
              {d.downloads && <a className="icon" aria-label={`Download ${b.title}`} href={`/api/p/${slug}/download/${b.id}?v=${visitor}`} onClick={(e) => e.stopPropagation()}><Download size={18} /></a>}
            </span>
          </li>
        ))}
      </ul>
      {!d.beats.length && <p className="empty-line">This folder is empty for now.</p>}
      <footer className="pub-foot">Shared with <Logo /></footer>
      <PlayerBar extra={(t) => <button className={`icon heart${likes.includes(t.id) ? ' on' : ''}`} aria-label="Favourite" onClick={() => like(t.id)}><Heart size={18} fill={likes.includes(t.id) ? 'currentColor' : 'none'} /></button>} />
    </main>
  );
}
