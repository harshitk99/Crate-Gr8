import { AudioLines, CircleHelp, Download, Folder, FolderPlus, Heart, Link2, Menu, MoreHorizontal, Pencil, Play, Plus, Search, Settings2, SlidersHorizontal, Trash2, UserRound, X } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { memo, useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import { api, color, copy, keyShort, monthName, plural, time, total, useToast, type Beat, type Catalog, type Label, type Library, type Share, type User } from './lib';
import { player, usePlayer, type Track } from './player';
import { EditSheet, LanesSheet, LinkBox, linkFor, SettingsSheet, ShareSheet } from './Sheets';
import { Art, Logo, PlayerBar, Popover, Segmented, spring, Tick, Toggle, useKeys, Wave } from './ui';
import { fromDrop, uploads, useUploads } from './upload';

type Group = 'month' | 'artist' | 'genre';
type View = { artist?: string; genre?: string; check?: boolean; share?: string };
// Phone browsers mostly can't pick a folder, so they get the file picker instead.
const phone = matchMedia('(hover: none) and (max-width: 820px)').matches;
type Pop = { kind: 'artist' | 'genre' | 'more'; ids: string[]; rect: DOMRect } | null;

export function App({ user, setUser }: { user: User; setUser: (u: User | null) => void }) {
  const [lib, setLib] = useState<Library | null>(null), [catalog, setCatalog] = useState<Catalog | null>(null), say = useToast();
  const [view, setView] = useState<View>({}), [group, setGroup] = useState<Group>('month'), [q, setQ] = useState(''), dq = useDeferredValue(q);
  const [sel, setSel] = useState<Set<string>>(new Set()), last = useRef<string | null>(null);
  const [lanes, setLanes] = useState(!user.onboarded), [sharing, setSharing] = useState<Beat[] | null>(null), [editing, setEditing] = useState<Beat | null>(null), [settings, setSettings] = useState(false), [drawer, setDrawer] = useState(false), [pop, setPop] = useState<Pop>(null), [dragging, setDragging] = useState(false);
  const pickDir = useRef<HTMLInputElement>(null), pickFiles = useRef<HTMLInputElement>(null);

  /* data: one refresh at a time, never more than one a second while beats pour in */
  const busy = useRef(false), again = useRef(false);
  const refresh = useCallback(async () => {
    if (busy.current) { again.current = true; return; }
    busy.current = true;
    try { setLib(await api('/library')); } catch (e: any) { if (e.status === 401) setUser(null); }
    setTimeout(() => { busy.current = false; if (again.current) { again.current = false; refresh(); } }, 700);
  }, []);
  useEffect(() => {
    refresh(); api('/catalog').then(setCatalog, () => {});
    const es = new EventSource('/api/events'); es.onmessage = refresh; es.onopen = refresh; return () => es.close();
  }, []);
  useKeys();

  /* dropping a folder anywhere */
  useEffect(() => {
    let depth = 0; const files = (e: DragEvent) => e.dataTransfer?.types.includes('Files');
    const en = (e: DragEvent) => { if (files(e)) { depth++; setDragging(true); } }, lv = (e: DragEvent) => { if (files(e) && --depth <= 0) { depth = 0; setDragging(false); } };
    const ov = (e: DragEvent) => { if (files(e)) e.preventDefault(); };
    const dr = async (e: DragEvent) => { if (!files(e)) return; e.preventDefault(); depth = 0; setDragging(false); uploads.reading(); uploads.add(await fromDrop(e.dataTransfer!)); };
    addEventListener('dragenter', en); addEventListener('dragleave', lv); addEventListener('dragover', ov); addEventListener('drop', dr);
    return () => { removeEventListener('dragenter', en); removeEventListener('dragleave', lv); removeEventListener('dragover', ov); removeEventListener('drop', dr); };
  }, []);
  const picked = (e: React.ChangeEvent<HTMLInputElement>) => { const f = [...(e.target.files || [])]; e.target.value = ''; if (f.length) uploads.add(f.map((file) => ({ file, path: file.webkitRelativePath || file.name }))); };

  const labels = useMemo(() => new Map(lib?.labels.map((l) => [l.id, l])), [lib?.labels]);
  const ready = useMemo(() => (lib?.beats || []).filter((b) => b.status === 'ready'), [lib?.beats]);
  const tracks = useMemo(() => new Map(ready.map((b) => [b.id, { id: b.id, title: b.title, src: `/api/beats/${b.id}/stream`, sub: `${labels.get(b.artist.id!)?.name || 'Unsorted'} · ${Math.round(b.bpm)} BPM · ${keyShort(b.key)}`, slot: labels.get(b.artist.id!)?.slot ?? null, peaks: b.peaks, duration: b.duration } as Track])), [ready, labels]);
  const share = lib?.shares.find((s) => s.id === view.share);

  const shown = useMemo(() => {
    const words = dq.toLowerCase().split(/\s+/).filter(Boolean);
    const list = share ? share.beats.map((id) => ready.find((b) => b.id === id)!).filter(Boolean) : ready;
    return list.filter((b) => (!view.artist || (b.artist.id || 'none') === view.artist) && (!view.genre || (b.genre.id || 'none') === view.genre) && (!view.check || b.artist.unsure)
      && words.every((w) => `${b.title} ${b.filename} ${labels.get(b.artist.id!)?.name || ''} ${labels.get(b.genre.id!)?.name || ''} ${b.key} ${keyShort(b.key)} ${Math.round(b.bpm)} ${monthName(b.date)}`.toLowerCase().includes(w)));
  }, [ready, view, dq, labels, share]);

  const groups = useMemo(() => {
    const m = new Map<string, Beat[]>();
    for (const b of shown) { const k = share ? 'all' : group === 'month' ? b.date.slice(0, 7) : b[group].id || 'none'; (m.get(k) || m.set(k, []).get(k)!).push(b); }
    const out = [...m].map(([key, beats]) => ({ key, beats, title: group === 'month' ? (share ? '' : monthName(key)) : labels.get(key)?.name || 'Unsorted' }));
    return group === 'month' ? out : out.sort((a, b) => (+(a.key === 'none') - +(b.key === 'none')) || b.beats.length - a.beats.length);
  }, [shown, group, labels, share]);
  const flat = useMemo(() => groups.flatMap((g) => g.beats), [groups]), flatRef = useRef(flat); flatRef.current = flat;
  const tracksRef = useRef(tracks); tracksRef.current = tracks;
  const list = useCallback(() => flatRef.current.map((b) => tracksRef.current.get(b.id)!), []);

  const pick = useCallback((id: string, shift: boolean) => {
    const from = last.current; last.current = id;
    setSel((s) => {
      const n = new Set(s), f = flatRef.current;
      if (shift && from) { const a = f.findIndex((b) => b.id === from), z = f.findIndex((b) => b.id === id); if (a >= 0 && z >= 0) { for (let i = Math.min(a, z); i <= Math.max(a, z); i++) n.add(f[i].id); return n; } }
      if (n.has(id)) n.delete(id); else n.add(id); return n;
    });
  }, []);
  const many = (ids: string[], on: boolean) => setSel((s) => { const n = new Set(s); ids.forEach((i) => (on ? n.add(i) : n.delete(i))); return n; });
  const openPop = useCallback((kind: 'artist' | 'genre' | 'more', ids: string[], el: Element) => setPop({ kind, ids, rect: el.getBoundingClientRect() }), []);
  useEffect(() => {
    const f = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).closest('input,textarea,[role=dialog]')) return;
      if (e.key === 'Escape') setSel(new Set()); if ((e.metaKey || e.ctrlKey) && e.key === 'a') { e.preventDefault(); setSel(new Set(flatRef.current.map((b) => b.id))); }
    }; addEventListener('keydown', f); return () => removeEventListener('keydown', f);
  }, []);

  if (!lib) return null;
  const picks = lib.beats.filter((b) => sel.has(b.id));
  const go = (v: View) => { setView(v); setDrawer(false); setSel(new Set()); window.scrollTo(0, 0); };
  const act = async (fn: () => Promise<any>, ok?: string, undo?: () => void) => { try { await fn(); if (ok) say(ok, undo); refresh(); } catch (e: any) { say(e.message); } };
  const remove = (ids: string[]) => act(() => api('/beats/delete', 'POST', { ids }), `${plural(ids.length, 'beat')} deleted`, () => act(() => api('/beats/restore', 'POST', { ids }))).then(() => setSel(new Set()));
  const setLabel = (kind: 'artist' | 'genre', ids: string[], name: string) => { setPop(null); act(() => api('/beats', 'PATCH', { ids, [kind]: name }), name === 'auto' ? 'Sorted automatically' : `${plural(ids.length, 'beat')} moved to ${name}`); };
  const unsure = ready.filter((b) => b.artist.unsure).length, broken = lib.beats.filter((b) => b.status === 'error');
  const heading = share ? share.title : view.check ? 'To check' : view.artist ? labels.get(view.artist)?.name || 'Unsorted' : view.genre ? labels.get(view.genre)?.name || 'Unsorted' : 'Library';
  const side = (kind: 'artist' | 'genre') => {
    const n = new Map<string, number>(); for (const b of ready) n.set(b[kind].id || 'none', (n.get(b[kind].id || 'none') || 0) + 1);
    return [...n].sort((a, b) => (+(a[0] === 'none') - +(b[0] === 'none')) || b[1] - a[1]).map(([id, c]) => <button key={id} className="nav" aria-current={view[kind] === id || undefined} onClick={() => go(view[kind] === id ? {} : { [kind]: id })}>{kind === 'artist' && <i className="dot" style={{ background: color(labels.get(id)?.slot) }} />}<span>{labels.get(id)?.name || 'Unsorted'}</span><em>{c}</em></button>);
  };

  return (
    <div className={`app${sel.size ? ' selecting' : ''}`}>
      <input ref={pickDir} type="file" hidden multiple {...({ webkitdirectory: '' } as any)} onChange={picked} /><input ref={pickFiles} type="file" hidden multiple accept=".mp3,.wav,.aif,.aiff,.flac,.m4a,.ogg,audio/*" onChange={picked} />
      <AnimatePresence>{drawer && <motion.div className="scrim side-scrim" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onClick={() => setDrawer(false)} />}</AnimatePresence>
      <nav className={`side${drawer ? ' open' : ''}`} aria-label="Library">
        <Logo />
        <button className="nav" aria-current={!Object.keys(view).length || undefined} onClick={() => go({})}><AudioLines size={17} /><span>Library</span><em>{ready.length}</em></button>
        {unsure > 0 && <button className="nav" aria-current={view.check || undefined} onClick={() => go({ check: true })}><CircleHelp size={17} /><span>To check</span><em>{unsure}</em></button>}
        <h3>Shared folders</h3>
        {lib.shares.map((s) => <button key={s.id} className="nav" aria-current={view.share === s.id || undefined} onClick={() => go({ share: s.id })}><Folder size={17} /><span>{s.title}</span><em>{s.active ? s.beats.length : 'Off'}</em></button>)}
        {!lib.shares.length && <p className="side-hint">Select beats, then Share.</p>}
        {ready.length > 0 && <><h3>Artists</h3>{side('artist')}<h3>Genres</h3>{side('genre')}</>}
        <div className="side-foot"><button className="nav" onClick={() => { setLanes(true); setDrawer(false); }}><SlidersHorizontal size={17} /><span>Sorting</span></button><button className="nav" onClick={() => { setSettings(true); setDrawer(false); }}><UserRound size={17} /><span>{user.name}</span></button></div>
      </nav>

      <main className="main">
        <header className="bar">
          <button className="icon menu" aria-label="Open menu" onClick={() => setDrawer(true)}><Menu size={20} /></button>
          <label className="search"><Search size={16} /><input value={q} onChange={(e) => setQ(e.target.value)} placeholder={phone ? 'Search' : 'Search name, artist, key or BPM'} aria-label="Search beats" />{q && <button className="icon" aria-label="Clear search" onClick={() => setQ('')}><X size={15} /></button>}</label>
          <button className="btn add-files" onClick={() => pickFiles.current!.click()}><Plus size={16} />Files</button>
          {phone ? <button className="btn primary" onClick={() => pickFiles.current!.click()}><Plus size={16} />Add beats</button> : <button className="btn primary" onClick={() => pickDir.current!.click()}><FolderPlus size={16} />Add folder</button>}
        </header>

        {!lib.beats.length ? (
          <section className="empty">
            <div className="empty-art" aria-hidden>{[1, 2, 3, 4, 5].map((c, i) => <i key={c} style={{ '--c': `var(--c${c})`, '--i': i } as any} />)}</div>
            <h1>{phone ? 'Add your beats' : 'Drop your beats folder here'}</h1><p>Any depth of folders, hundreds of files. Crate files every beat by month, artist and genre.</p>
            <div className="acts">{!phone && <button className="btn primary" onClick={() => pickDir.current!.click()}>Choose a folder</button>}<button className={`btn${phone ? ' primary' : ''}`} onClick={() => pickFiles.current!.click()}>Choose files</button></div>
          </section>
        ) : <>
          <div className="title"><div><h1>{heading}</h1><p>{plural(shown.length, 'beat')}{shown.length > 0 && `, ${total(shown.reduce((s, b) => s + b.duration, 0))}`}{view.check && '. Crate wasn’t sure who these sound like. Tap the name to fix one, and it learns.'}</p></div>
            {!share && <Segmented label="Group by" value={group} set={setGroup} options={[['month', 'Month'], ['artist', 'Artist'], ['genre', 'Genre']]} />}</div>
          {share ? <ShareHead s={share} key={share.id} act={act} gone={() => go({})} play={() => shown[0] && player.play(tracks.get(shown[0].id)!, list())} />
            : <Timeline beats={shown} labels={labels} jump={(m) => { setGroup('month'); requestAnimationFrame(() => requestAnimationFrame(() => document.getElementById(`g-${m}`)?.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' }))); }} />}
          {broken.length > 0 && !share && <div className="broken"><p><b>{plural(broken.length, 'file')} couldn’t be read:</b> {broken.slice(0, 3).map((b) => b.filename).join(', ')}{broken.length > 3 && ' and more'}</p><button className="btn" onClick={() => remove(broken.map((b) => b.id))}>Remove</button></div>}
          {!shown.length && ready.length > 0 && <p className="empty-line">{q ? `Nothing matches “${q}”.` : share ? 'This folder is empty. Select beats in your library and choose Share to add some.' : 'Nothing here.'}</p>}
          {groups.map((g) => { const ids = g.beats.map((b) => b.id), n = ids.filter((i) => sel.has(i)).length; return (
            <section key={g.key} id={`g-${g.key}`} className="group">
              {g.title && <header><h2>{g.title}</h2><Mix beats={g.beats} labels={labels} by={group === 'artist' ? 'none' : 'artist'} count={g.beats.length} /><button className="link" onClick={() => many(ids, n < ids.length)}>{n === ids.length ? 'Deselect' : 'Select all'}</button></header>}
              <ul className="rows" style={{ "--n": g.beats.length } as any}>{g.beats.map((b) => <Row key={b.id} b={b} t={tracks.get(b.id)!} list={list} on={sel.has(b.id)} artist={labels.get(b.artist.id!)} genre={labels.get(b.genre.id!)} pick={pick} pop={openPop} stats={share?.stats[b.id]} shared={!!share} />)}</ul>
            </section>); })}
        </>}
      </main>

      <div className="dock">
        <AnimatePresence>{sel.size > 0 && (
          <motion.div className="selbar glass" role="toolbar" aria-label="Selected beats" initial={{ y: 60, opacity: 0, scale: 0.96 }} animate={{ y: 0, opacity: 1, scale: 1 }} exit={{ y: 60, opacity: 0, scale: 0.96 }} transition={spring}>
            <button className="icon" aria-label="Clear selection" onClick={() => setSel(new Set())}><X size={18} /></button><b>{sel.size}<span> selected</span></b>
            <button className="btn quiet" onClick={(e) => openPop('artist', [...sel], e.currentTarget)}>Artist</button><button className="btn quiet" onClick={(e) => openPop('genre', [...sel], e.currentTarget)}>Genre</button>
            {share && <button className="btn quiet" onClick={() => act(() => api(`/shares/${share.id}`, 'PATCH', { remove: [...sel] }), 'Taken out of the folder').then(() => setSel(new Set()))}>Take out</button>}
            <button className="icon" aria-label="Delete" onClick={() => remove([...sel])}><Trash2 size={18} /></button>
            <button className="btn primary" onClick={() => setSharing(picks.filter((b) => b.status === 'ready'))}><Link2 size={16} />Share</button>
          </motion.div>)}</AnimatePresence>
        <PlayerBar />
      </div>
      <UploadCard lib={lib} labels={labels} select={(ids) => { go({}); setSel(new Set(ids)); }} />
      <AnimatePresence>{dragging && <motion.div className="dropzone" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.15 }}><motion.div initial={{ scale: 0.95 }} animate={{ scale: 1 }} transition={spring}><FolderPlus size={34} strokeWidth={1.6} /><h2>Drop to add</h2><p>Folders inside folders are fine</p></motion.div></motion.div>}</AnimatePresence>

      {pop?.kind === 'more' ? <Popover anchor={pop.rect} onClose={() => setPop(null)} label="Beat options"><div className="menu">
        <button onClick={() => { setEditing(lib.beats.find((b) => b.id === pop.ids[0])!); setPop(null); }}><Pencil size={16} />Edit details</button>
        <button onClick={() => { setSharing(lib.beats.filter((b) => pop.ids.includes(b.id))); setPop(null); }}><Link2 size={16} />Share</button>
        <a href={`/api/beats/${pop.ids[0]}/download`} onClick={() => setPop(null)}><Download size={16} />Download</a>
        <button className="danger" onClick={() => { remove(pop.ids); setPop(null); }}><Trash2 size={16} />Delete</button></div></Popover>
        : pop && <LabelPop pop={pop as any} beats={lib.beats} labels={lib.labels} catalog={catalog} onClose={() => setPop(null)} set={setLabel} />}
      <LanesSheet open={lanes} onClose={() => { setLanes(false); if (!user.onboarded) setUser({ ...user, onboarded: true }); }} labels={lib.labels} catalog={catalog} first={!user.onboarded} saved={refresh} />
      <ShareSheet open={!!sharing} onClose={() => setSharing(null)} beats={sharing || []} lib={lib} refresh={refresh} done={() => setSel(new Set())} />
      <EditSheet beat={editing} onClose={() => setEditing(null)} refresh={refresh} /><SettingsSheet open={settings} onClose={() => setSettings(false)} user={user} setUser={setUser} />
    </div>
  );
}

const Row = memo(function Row({ b, t, list, on, artist, genre, pick, pop, stats, shared }: { b: Beat; t: Track; list: () => Track[]; on: boolean; artist?: Label; genre?: Label; pick: (id: string, shift: boolean) => void; pop: (k: 'artist' | 'genre' | 'more', ids: string[], el: Element) => void; stats?: Share['stats'][string]; shared: boolean }) {
  const { track } = usePlayer();
  return (
    <li className={`row${on ? ' sel' : ''}${track?.id === b.id ? ' playing' : ''}${shared ? ' has-stats' : ''}`} onClick={(e) => pick(b.id, e.shiftKey)}>
      <Tick on={on} label={`Select ${b.title}`} onClick={(e) => pick(b.id, e.shiftKey)} />
      <Art track={t} list={list} />
      <div className="row-main"><b>{b.title}</b><small>
        <button className="tag" title={b.artist.why || undefined} onClick={(e) => { e.stopPropagation(); pop('artist', [b.id], e.currentTarget); }}>{artist?.name || 'Add artist'}{b.artist.unsure && '?'}</button>
        <button className="tag" title={b.genre.why || undefined} onClick={(e) => { e.stopPropagation(); pop('genre', [b.id], e.currentTarget); }}>{genre?.name || 'Add genre'}</button></small></div>
      <Wave track={t} list={list} />
      {shared && <span className="stats" title="Listens and favourites"><span><Play size={12} fill="currentColor" strokeWidth={0} />{stats?.play || 0}</span><span><Heart size={12} fill="currentColor" strokeWidth={0} />{stats?.like || 0}</span><span><Download size={12} strokeWidth={2.6} />{stats?.download || 0}</span></span>}
      <span className="num">{Math.round(b.bpm)}<small> BPM</small></span><span className="num">{keyShort(b.key)}</span><span className="num dur">{time(b.duration)}</span>
      <button className="icon more" aria-label={`Options for ${b.title}`} onClick={(e) => { e.stopPropagation(); pop('more', [b.id], e.currentTarget); }}><MoreHorizontal size={18} /></button>
    </li>
  );
});

function tally(beats: Beat[], labels: Map<string, Label>) {
  const m = new Map<string, { name: string; slot: number | null; n: number }>();
  for (const b of beats) { const l = labels.get(b.artist.id!), k = l?.slot ? l.id : l ? 'other' : 'none', e = m.get(k) || { name: l?.slot ? l.name : l ? 'Other artists' : 'Unsorted', slot: l?.slot ?? null, n: 0 }; e.n++; m.set(k, e); }
  return [...m.values()].sort((a, b) => (a.slot ?? 99) - (b.slot ?? 99));
}
function Mix({ beats, labels, by, count }: { beats: Beat[]; labels: Map<string, Label>; by: 'artist' | 'none'; count: number }) {
  const t = tally(beats, labels);
  return <div className="mix"><span>{plural(count, 'beat')}</span>{by === 'artist' && t.length > 1 && <span className="mixbar" role="img" aria-label={t.map((x) => `${x.name} ${x.n}`).join(', ')} title={t.map((x) => `${x.name} ${x.n}`).join('\n')}>{t.map((x) => <i key={x.name} style={{ flexGrow: x.n, background: color(x.slot) }} />)}</span>}</div>;
}

/** Output per month, stacked by artist. Also the fastest way to jump to a month. */
function Timeline({ beats, labels, jump }: { beats: Beat[]; labels: Map<string, Label>; jump: (m: string) => void }) {
  const [hover, setHover] = useState<string | null>(null), box = useRef<HTMLDivElement>(null);
  const months = useMemo(() => {
    const m = new Map<string, Beat[]>(); for (const b of beats) { const k = b.date.slice(0, 7); (m.get(k) || m.set(k, []).get(k)!).push(b); }
    const ks = [...m.keys()].sort(); if (!ks.length) return [];
    const out: { m: string; beats: Beat[] }[] = [], [y, mo] = ks[0].split('-').map(Number);
    for (let i = 0; i < 600; i++) { const k = new Date(Date.UTC(y, mo - 1 + i, 1)).toISOString().slice(0, 7); out.push({ m: k, beats: m.get(k) || [] }); if (k === ks.at(-1)) break; }
    return out;
  }, [beats]);
  useEffect(() => { if (box.current) box.current.scrollLeft = 1e6; }, [months.length]);
  if (months.length < 2) return null;
  const max = Math.max(...months.map((m) => m.beats.length)), legend = tally(beats, labels), h = months.find((m) => m.m === hover);
  return (
    <figure className="tl">
      <figcaption>{h ? <><b>{monthName(h.m)}</b><span>{plural(h.beats.length, 'beat')}</span>{tally(h.beats, labels).map((x) => <span key={x.name} className="key"><i style={{ background: color(x.slot) }} />{x.name} {x.n}</span>)}</> : <><b>Beats per month</b>{legend.length > 1 && legend.map((x) => <span key={x.name} className="key"><i style={{ background: color(x.slot) }} />{x.name}</span>)}</>}</figcaption>
      <div className="tl-plot" ref={box} onPointerLeave={() => setHover(null)}>{months.map(({ m, beats: bs }) => (
        <button key={m} className="tl-col" disabled={!bs.length} aria-label={`${monthName(m)}, ${plural(bs.length, 'beat')}`} onPointerEnter={() => setHover(m)} onFocus={() => setHover(m)} onBlur={() => setHover(null)} onClick={() => jump(m)}>
          <span className="tl-bar" style={{ height: `${(bs.length / max) * 100}%` }}>{tally(bs, labels).reverse().map((x) => <i key={x.name} style={{ flexGrow: x.n, background: color(x.slot) }} />)}</span>
          <small>{monthName(m, { month: 'short' })}{(m.endsWith('-01') || m === months[0].m) && <em>{m.slice(0, 4)}</em>}</small></button>))}</div>
    </figure>
  );
}

function LabelPop({ pop, beats, labels, catalog, onClose, set }: { pop: { kind: 'artist' | 'genre'; ids: string[]; rect: DOMRect }; beats: Beat[]; labels: Label[]; catalog: Catalog | null; onClose: () => void; set: (k: 'artist' | 'genre', ids: string[], n: string) => void }) {
  const [q, setQ] = useState(''), b = pop.ids.length === 1 ? beats.find((x) => x.id === pop.ids[0]) : null, v = b?.[pop.kind], cur = labels.find((l) => l.id === v?.id)?.name, s = q.trim().toLowerCase();
  const mine = labels.filter((l) => l.kind === pop.kind).map((l) => l.name), cat = pop.kind === 'artist' ? catalog?.artists.map((a) => a.name) || [] : catalog?.genres || [];
  const opts = [...new Set(s || pop.kind === 'genre' ? [...mine, ...cat] : mine)].filter((n) => n.toLowerCase().includes(s)).slice(0, 40), exact = [...mine, ...cat].some((n) => n.toLowerCase() === s);
  return (
    <Popover anchor={pop.rect} onClose={onClose} label={`Choose ${pop.kind}`}>
      {v?.why && <div className="why"><p>{v.why}.</p>{v.scores && v.scores.length > 1 && <ul>{v.scores.map((x) => <li key={x.name}><span>{x.name}</span><i><b style={{ width: `${x.p * 100}%` }} /></i><em>{Math.round(x.p * 100)}%</em></li>)}</ul>}</div>}
      <input value={q} autoFocus={matchMedia('(hover:hover)').matches} onChange={(e) => setQ(e.target.value)} placeholder={pop.kind === 'artist' ? 'Find or add an artist' : 'Find or add a genre'} aria-label={`Find ${pop.kind}`} onKeyDown={(e) => { if (e.key === 'Enter' && s) set(pop.kind, pop.ids, exact || !opts.length ? q.trim() : opts[0]); }} />
      <div className="menu scroll">{opts.map((n) => <button key={n} onClick={() => set(pop.kind, pop.ids, n)} aria-current={n === cur || undefined}>{pop.kind === 'artist' && <i className="dot" style={{ background: color(labels.find((l) => l.kind === 'artist' && l.name === n)?.slot) }} />}{n}</button>)}
        {s && !exact && <button onClick={() => set(pop.kind, pop.ids, q.trim())}><Plus size={16} />Add “{q.trim()}”</button>}</div>
      {(!v || v.source === 'manual') && <button className="auto" onClick={() => set(pop.kind, pop.ids, 'auto')}>Let Crate decide</button>}
    </Popover>
  );
}

function ShareHead({ s, act, gone, play }: { s: Share; act: (f: () => Promise<any>, ok?: string) => Promise<void>; gone: () => void; play: () => void }) {
  const [more, setMore] = useState(false), [sure, setSure] = useState(false), [title, setTitle] = useState(s.title), [note, setNote] = useState(s.note), say = useToast(), patch = (p: any, ok?: string) => act(() => api(`/shares/${s.id}`, 'PATCH', p), ok);
  const sum = (k: 'play' | 'like' | 'download') => Object.values(s.stats).reduce((n, x) => n + x[k], 0);
  return (
    <section className="share-head">
      <p className="tot">{s.active ? (['play', 'like', 'download'] as const).map((k, i) => { const n = sum(k); return <span key={k}><b>{n}</b> {['listen', 'favourite', 'download'][i]}{n === 1 ? '' : 's'}</span>; }) : 'This link is off. Nobody can open it.'}</p>
      <div className="acts"><button className="btn primary" onClick={async () => { if (await copy(linkFor(s))) say('Link copied'); }}><Link2 size={16} />Copy link</button><button className="btn" onClick={play}><Play size={15} fill="currentColor" strokeWidth={0} />Play</button><button className="btn" aria-expanded={more} onClick={() => setMore(!more)}><Settings2 size={16} />Options</button></div>
      <AnimatePresence initial={false}>{more && <motion.div className="opts" initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }} transition={spring}><div>
        <LinkBox share={s} />
        <div className="two"><label className="field"><h3>Name</h3><input value={title} maxLength={80} onChange={(e) => setTitle(e.target.value)} onBlur={() => title.trim() && title !== s.title && patch({ title })} /></label><label className="field"><h3>Message</h3><input value={note} maxLength={500} onChange={(e) => setNote(e.target.value)} onBlur={() => note !== s.note && patch({ note })} /></label></div>
        <Toggle on={s.downloads} set={(downloads) => patch({ downloads })} label="Allow downloads" hint="Off means listening only" /><Toggle on={s.active} set={(active) => patch({ active })} label="Link is on" hint="Turn off to stop anyone opening it" />
        {sure ? <p className="sure">Delete this folder and its link? Your beats stay in the library. <button className="btn danger" onClick={() => act(() => api(`/shares/${s.id}`, 'DELETE'), 'Folder deleted').then(gone)}>Delete folder</button><button className="btn" onClick={() => setSure(false)}>Keep it</button></p> : <button className="link danger" onClick={() => setSure(true)}>Delete folder</button>}
      </div></motion.div>}</AnimatePresence>
    </section>
  );
}

function UploadCard({ lib, labels, select }: { lib: Library; labels: Map<string, Label>; select: (ids: string[]) => void }) {
  const u = useUploads(), by = new Map(lib.beats.map((b) => [b.id, b]));
  const it = u.items, size = it.reduce((s, i) => s + i.file.size, 0) || 1, sent = it.reduce((s, i) => s + Math.min(i.sent, i.file.size), 0), up = it.filter((i) => i.state === 'wait' || i.state === 'up').length, fail = it.filter((i) => i.state === 'fail'), dup = it.filter((i) => i.state === 'dup').length + u.known;
  const fresh = it.filter((i) => i.state === 'done'), ready = fresh.map((i) => by.get(i.id!)).filter((b): b is Beat => b?.status === 'ready'), settled = fresh.filter((i) => { const b = by.get(i.id!); return b && ['ready', 'error'].includes(b.status); }).length, sorting = fresh.length - settled;
  const done = !u.reading && !up && !sorting, t = tally(ready, labels), pct = it.length ? (0.7 * sent) / size + (0.3 * (settled + dup - u.known + fail.length)) / it.length : done ? 1 : 0;
  return (
    <AnimatePresence>{u.open && (
      <motion.aside className="upcard glass" aria-label="Upload" initial={{ opacity: 0, y: 40, scale: 0.96 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: 40, scale: 0.96 }} transition={spring}>
        <header><b role="status">{u.reading ? 'Reading your folders…' : up ? `Uploading ${it.length - up + 1} of ${it.length}` : sorting ? `Listening to ${plural(sorting, 'beat')}…` : ready.length ? `${plural(ready.length, 'beat')} sorted` : dup ? 'Already in your library' : 'No audio files found'}</b>{(done || !up) && <button className="icon" aria-label="Close" onClick={() => uploads.close()}><X size={16} /></button>}</header>
        {!done && <div className="prog"><i style={{ transform: `scaleX(${u.reading ? 0.02 : pct})` }} /></div>}
        {t.length > 0 && <><div className="mixbar">{t.map((x) => <motion.i key={x.name} animate={{ flexGrow: x.n }} transition={spring} style={{ background: color(x.slot) }} />)}</div><ul>{t.map((x) => <li key={x.name}><i className="dot" style={{ background: color(x.slot) }} />{x.name}<em>{x.n}</em></li>)}</ul></>}
        {done && dup > 0 && ready.length > 0 && <p>{plural(dup, 'duplicate')} skipped</p>}{done && u.ignored > 0 && <p>{plural(u.ignored, 'other file')} ignored (not audio)</p>}
        {fail.length > 0 && <p className="err">{plural(fail.length, 'file')} didn’t upload. {fail[0].error} {!up && <button className="link" onClick={() => uploads.retry()}>Try again</button>}</p>}
        {done && ready.length > 0 && <button className="btn block" onClick={() => { select(ready.map((b) => b.id)); uploads.close(); }}>Select {ready.length === 1 ? 'it' : `all ${ready.length}`}</button>}
      </motion.aside>)}</AnimatePresence>
  );
}
