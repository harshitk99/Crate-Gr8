import { Check, Copy, ExternalLink, Folder, Mail, MessageCircle, Plus, Share2, X } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { api, copy, isLocal, plural, useToast, type Beat, type Catalog, type Label, type Library, type Share, type User } from './lib';
import { Sheet, Toggle } from './ui';

let publicUrl: string | null = null; api('/config').then((c) => (publicUrl = c.publicUrl), () => {});
export const linkFor = (s: Share) => `${publicUrl || location.origin}/s/${s.slug}`;

/* ---------- Which artists and genres to sort into ---------- */
export function LanesSheet({ open, onClose, labels, catalog, first, saved }: { open: boolean; onClose: () => void; labels: Label[]; catalog: Catalog | null; first: boolean; saved: () => void }) {
  type L = { name: string; base: string | null };
  const [artists, setArtists] = useState<L[]>([]), [genres, setGenres] = useState<string[]>([]), [q, setQ] = useState(''), [gq, setGq] = useState(''), [busy, setBusy] = useState(false), say = useToast();
  useEffect(() => { if (open) { const a = labels.filter((l) => l.active); setArtists(a.filter((l) => l.kind === 'artist').map((l) => ({ name: l.name, base: l.base }))); setGenres(a.filter((l) => l.kind === 'genre').map((l) => l.name)); setQ(''); setGq(''); } }, [open]);
  const known = useMemo(() => new Set(catalog?.artists.map((a) => a.name)), [catalog]);
  if (!catalog) return null;
  const has = (n: string) => artists.some((a) => a.name.toLowerCase() === n.toLowerCase());
  const add = (n: string) => { n = n.trim(); if (n && !has(n)) { const c = catalog.artists.find((a) => a.name.toLowerCase() === n.toLowerCase()); setArtists([...artists, { name: c?.name || n, base: null }]); } setQ(''); };
  const hits = (q ? catalog.artists.map((a) => a.name).filter((n) => n.toLowerCase().includes(q.trim().toLowerCase())) : [...new Set([...labels.filter((l) => l.kind === 'artist').map((l) => l.name), ...catalog.starters])]).filter((n) => !has(n)).slice(0, 9);
  const custom = q.trim() && !catalog.artists.some((a) => a.name.toLowerCase() === q.trim().toLowerCase()) && !has(q.trim());
  const allG = [...new Set([...catalog.genres, ...genres])], addG = () => { const g = gq.trim(); if (g) { const c = allG.find((x) => x.toLowerCase() === g.toLowerCase()) || g; if (!genres.includes(c)) setGenres([...genres, c]); } setGq(''); };
  const save = async () => { setBusy(true); try { await api('/lanes', 'PUT', { artists: q.trim() && custom ? [...artists, { name: q.trim() }] : artists, genres }); saved(); onClose(); if (!first) say('Library re-sorted'); } catch (e: any) { say(e.message); } setBusy(false); };
  return (
    <Sheet open={open} onClose={onClose} wide title={first ? 'What do you make?' : 'Sort beats into'} footer={<>{first && <button className="btn" onClick={onClose}>Skip for now</button>}<button className="btn primary" disabled={busy} onClick={save}>{busy ? 'Sorting…' : first ? 'Continue' : 'Sort my library'}</button></>}>
      <p className="lede">Add the artists and genres your beats are for. Crate reads file names and folders first, then listens to anything that isn’t labelled.</p>
      <section className="field"><h3>Artists</h3>
        <div className="chips">{artists.map((a) => <button key={a.name} className="chip on" onClick={() => setArtists(artists.filter((x) => x !== a))} aria-label={`Remove ${a.name}`}>{a.name}<X size={13} /></button>)}</div>
        <input data-autofocus={matchMedia('(hover:hover)').matches || undefined} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Type any artist" aria-label="Add an artist" onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); add(custom ? q : hits[0] || q); } }} />
        <div className="chips">{custom && <button className="chip" onClick={() => add(q)}><Plus size={13} />Add “{q.trim()}”</button>}{hits.map((n) => <button key={n} className="chip" onClick={() => add(n)}><Plus size={13} />{n}</button>)}</div>
        {artists.filter((a) => !known.has(a.name)).map((a) => <label key={a.name} className="base"><span>Crate doesn’t know <b>{a.name}</b> yet. Closest genre?</span><select value={a.base || ''} onChange={(e) => setArtists(artists.map((x) => (x === a ? { ...a, base: e.target.value || null } : x)))}><option value="">Learn from my beats</option>{catalog.genres.map((g) => <option key={g}>{g}</option>)}</select></label>)}
      </section>
      <section className="field"><h3>Genres</h3><p className="hint">{genres.length ? 'Only these will be used.' : 'Leave empty to let Crate choose from all of them.'}</p>
        <div className="chips">{allG.map((g) => { const on = genres.includes(g); return <button key={g} className={`chip${on ? ' on' : ''}`} aria-pressed={on} onClick={() => setGenres(on ? genres.filter((x) => x !== g) : [...genres, g])}>{on ? <Check size={13} /> : <Plus size={13} />}{g}</button>; })}</div>
        <input value={gq} onChange={(e) => setGq(e.target.value)} onBlur={addG} placeholder="Add another genre" aria-label="Add a genre" onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); addG(); } }} />
      </section>
    </Sheet>
  );
}

/* ---------- Share ---------- */
export function LinkBox({ share }: { share: Share }) {
  const url = linkFor(share), [done, setDone] = useState(false), text = `${share.title}: ${url}`;
  return <>
    <div className="linkbox"><input readOnly value={url} aria-label="Link" onFocus={(e) => e.target.select()} /><button className="btn primary" onClick={async () => { if (await copy(url)) { setDone(true); setTimeout(() => setDone(false), 1800); } }}>{done ? <Check size={16} /> : <Copy size={16} />}{done ? 'Copied' : 'Copy link'}</button></div>
    <div className="sendrow">
      {'share' in navigator && <button className="btn" onClick={() => navigator.share({ title: share.title, url }).catch(() => {})}><Share2 size={16} />Send…</button>}
      <a className="btn" target="_blank" rel="noopener noreferrer" href={`https://wa.me/?text=${encodeURIComponent(text)}`}><MessageCircle size={16} />WhatsApp</a>
      <a className="btn" href={`mailto:?subject=${encodeURIComponent(share.title)}&body=${encodeURIComponent(url)}`}><Mail size={16} />Email</a>
      <a className="btn" target="_blank" href={`/s/${share.slug}`}><ExternalLink size={16} />Preview</a>
    </div>
    {isLocal(url) && <p className="warn">Crate is running on this computer only, so other people can’t open this link yet. The README shows how to put it online.</p>}
  </>;
}

export function ShareSheet({ open, onClose, beats, lib, refresh, done }: { open: boolean; onClose: () => void; beats: Beat[]; lib: Library; refresh: () => void; done: () => void }) {
  const [made, setMade] = useState<Share | null>(null), [title, setTitle] = useState(''), [note, setNote] = useState(''), [dl, setDl] = useState(true), [busy, setBusy] = useState(false), [n, setN] = useState(0), say = useToast();
  useEffect(() => {
    if (!open) return; setMade(null); setNote(''); setN(beats.length);
    const names = [...new Set(beats.map((b) => lib.labels.find((l) => l.id === b.artist.id)?.name))];
    setTitle(beats.length === 1 ? beats[0].title : names.length === 1 && names[0] ? `${names[0]} type beats` : 'New beats');
  }, [open]);
  const finish = async (p: Promise<Share>, msg: (s: Share) => string) => { setBusy(true); try { const s = await p; setMade(s); refresh(); done(); if (await copy(linkFor(s))) say(msg(s)); } catch (e: any) { say(e.message); } setBusy(false); };
  const ids = beats.map((b) => b.id), create = () => finish(api('/shares', 'POST', { ids, title, note, downloads: dl }), () => 'Link copied');
  return (
    <Sheet open={open} onClose={onClose} title={made ? 'Ready to send' : `Share ${plural(beats.length, 'beat')}`} footer={made ? <button className="btn" onClick={onClose}>Done</button> : <button className="btn primary" disabled={busy || !beats.length} onClick={create}>Create link</button>}>
      {made ? <><p className="lede"><b>{made.title}</b> has {plural(made.beats.length, 'beat')}{made.beats.length !== n ? ` (${n} just added)` : ''}. Anyone with the link can listen in their browser, no account needed.</p><LinkBox share={made} /></> : <>
        <label className="field"><h3>Folder name</h3><input data-autofocus value={title} maxLength={80} onChange={(e) => setTitle(e.target.value)} onFocus={(e) => e.target.select()} onKeyDown={(e) => e.key === 'Enter' && create()} /></label>
        <label className="field"><h3>Message <span>optional</span></h3><textarea rows={2} maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Let me know which ones you want stems for" /></label>
        <Toggle on={dl} set={setDl} label="Allow downloads" hint="Off means listening only" />
        {lib.shares.length > 0 && <section className="field"><h3>Or add to a folder you’ve already shared</h3><ul className="pick">{lib.shares.slice(0, 6).map((s) => <li key={s.id}><button disabled={busy} onClick={() => finish(api(`/shares/${s.id}`, 'PATCH', { add: ids }), () => 'Added. Link copied')}><Folder size={16} /><b>{s.title}</b><small>{plural(s.beats.length, 'beat')}</small></button></li>)}</ul></section>}
      </>}
    </Sheet>
  );
}

/* ---------- Edit one beat ---------- */
const ROOTS = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const DATE_WHY: Record<string, string> = { name: 'From the file name', folder: 'From the folder name', tag: 'From the file’s tags', file: 'From when the file was last changed', manual: 'You set this' };
export function EditSheet({ beat, onClose, refresh }: { beat: Beat | null; onClose: () => void; refresh: () => void }) {
  const [v, setV] = useState<any>({}), say = useToast();
  useEffect(() => { if (beat) setV({ title: beat.title, date: beat.date, bpm: beat.bpm, key: beat.key }); }, [beat?.id]);
  const save = async () => { const p: any = { ids: [beat!.id] }; for (const k of ['title', 'date', 'key'] as const) if (v[k] !== beat![k]) p[k] = v[k]; if (+v.bpm !== beat!.bpm) p.bpm = +v.bpm; try { if (Object.keys(p).length > 1) await api('/beats', 'PATCH', p); refresh(); onClose(); } catch (e: any) { say(e.message); } };
  return (
    <Sheet open={!!beat} onClose={onClose} title="Edit beat" footer={<><button className="btn" onClick={onClose}>Cancel</button><button className="btn primary" onClick={save}>Save</button></>}>
      <label className="field"><h3>Name</h3><input data-autofocus value={v.title ?? ''} onChange={(e) => setV({ ...v, title: e.target.value })} onKeyDown={(e) => e.key === 'Enter' && save()} /></label>
      <div className="two"><label className="field"><h3>BPM</h3><input type="number" step="0.1" value={v.bpm ?? ''} onChange={(e) => setV({ ...v, bpm: e.target.value })} /></label>
        <label className="field"><h3>Key</h3><select value={v.key ?? ''} onChange={(e) => setV({ ...v, key: e.target.value })}>{['minor', 'major'].flatMap((m) => ROOTS.map((r) => <option key={r + m}>{`${r} ${m}`}</option>))}</select></label></div>
      <div className="two"><button className="btn" onClick={() => setV({ ...v, bpm: v.bpm / 2 })}>Half time</button><button className="btn" onClick={() => setV({ ...v, bpm: v.bpm * 2 })}>Double time</button></div>
      <label className="field"><h3>Date</h3><input type="date" value={v.date ?? ''} onChange={(e) => setV({ ...v, date: e.target.value })} /><small className="hint">{DATE_WHY[beat?.dateSource || ''] || ''}</small></label>
      <p className="hint path">{beat?.path}</p>
    </Sheet>
  );
}

export function SettingsSheet({ open, onClose, user, setUser }: { open: boolean; onClose: () => void; user: User; setUser: (u: User | null) => void }) {
  const [name, setName] = useState(user.name), [contact, setContact] = useState(user.contact), say = useToast();
  return (
    <Sheet open={open} onClose={onClose} title="Your details" footer={<><button className="btn" onClick={() => api('/logout', 'POST').then(() => location.reload())}>Sign out</button><button className="btn primary" onClick={async () => { try { setUser(await api('/me', 'PATCH', { name, contact })); onClose(); } catch (e: any) { say(e.message); } }}>Save</button></>}>
      <label className="field"><h3>Producer name</h3><input value={name} maxLength={60} onChange={(e) => setName(e.target.value)} /></label>
      <label className="field"><h3>Contact <span>optional</span></h3><input value={contact} maxLength={200} onChange={(e) => setContact(e.target.value)} placeholder="Email, or a link to your Instagram" /><small className="hint">Shown on every folder you share.</small></label>
      <p className="hint">Signed in as {user.email}</p>
    </Sheet>
  );
}
