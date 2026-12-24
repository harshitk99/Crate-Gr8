import { useSyncExternalStore } from 'react';
import { api } from './lib';

export type Picked = { file: File; path: string };
type Item = Picked & { state: 'wait' | 'up' | 'done' | 'dup' | 'fail'; sent: number; id?: string; error?: string };
export type Batch = { items: Item[]; ignored: number; known: number; reading: boolean; open: boolean };

const AUDIO = /\.(mp3|wav|aiff?|flac|m4a|ogg)$/i;
let b: Batch = { items: [], ignored: 0, known: 0, reading: false, open: false };
const subs = new Set<() => void>(); let raf = 0;
const ping = () => { raf ||= requestAnimationFrame(() => { raf = 0; b = { ...b }; subs.forEach((f) => f()); }); };
export const useUploads = () => useSyncExternalStore((f) => { subs.add(f); return () => subs.delete(f); }, () => b);

/** Walk dropped folders, however deep. readEntries hands back at most 100 at a time. */
export async function fromDrop(dt: DataTransfer): Promise<Picked[]> {
  const roots = [...dt.items].map((i) => i.webkitGetAsEntry?.()).filter(Boolean) as FileSystemEntry[];
  if (!roots.length) return [...dt.files].map((file) => ({ file, path: file.name }));
  const out: Picked[] = [];
  const walk = async (e: FileSystemEntry): Promise<void> => {
    if (e.isFile) { const file = await new Promise<File | null>((ok) => (e as FileSystemFileEntry).file(ok, () => ok(null))); if (file) out.push({ file, path: e.fullPath.replace(/^\//, '') }); return; }
    const rd = (e as FileSystemDirectoryEntry).createReader();
    for (;;) { const some = await new Promise<FileSystemEntry[]>((ok) => rd.readEntries(ok, () => ok([]))); if (!some.length) break; for (const s of some) await walk(s); }
  };
  for (const r of roots) await walk(r);
  return out;
}

let running = 0;
function pump() {
  while (running < 4) {
    const it = b.items.find((i) => i.state === 'wait'); if (!it) break;
    it.state = 'up'; running++;
    send(it).finally(() => { running--; ping(); pump(); });
  }
}
async function send(it: Item) {
  for (let attempt = 0; ; attempt++) {
    const r = await new Promise<{ status: number; body: any }>((ok) => {
      const x = new XMLHttpRequest();
      x.open('POST', `/api/upload?path=${encodeURIComponent(it.path)}&mtime=${it.file.lastModified}`);
      x.setRequestHeader('Content-Type', 'application/octet-stream');
      x.upload.onprogress = (e) => { it.sent = e.loaded; ping(); };
      x.onload = () => { let body = {}; try { body = JSON.parse(x.responseText); } catch { /* not json */ } ok({ status: x.status, body }); };
      x.onerror = x.onabort = () => ok({ status: 0, body: {} });
      x.send(it.file);
    });
    if (r.status === 200) { it.sent = it.file.size; it.id = r.body.id; it.state = r.body.duplicate ? 'dup' : 'done'; return; }
    if (attempt < 2 && (r.status === 0 || r.status >= 500) && r.status !== 507) { await new Promise((ok) => setTimeout(ok, 1500 * (attempt + 1))); continue; }
    it.state = 'fail'; it.error = r.body.error || 'The connection dropped.'; return;
  }
}

export const uploads = {
  reading() { b.reading = true; b.open = true; ping(); },
  async add(picked: Picked[]) {
    const busy = b.items.some((i) => i.state === 'wait' || i.state === 'up');
    if (!busy) b = { ...b, items: [], ignored: 0, known: 0 };
    b.open = true;
    const good = picked.filter((p) => AUDIO.test(p.path) && !p.path.split('/').pop()!.startsWith('.'));
    b.ignored += picked.length - good.length;
    let skip: boolean[] = [];
    if (good.length) try { skip = (await api('/upload/check', 'POST', { files: good.map((p) => ({ path: p.path, size: p.file.size, mtime: p.file.lastModified })) })).skip; } catch { /* the upload itself still de-duplicates */ }
    good.forEach((p, i) => { if (skip[i]) b.known++; else b.items.push({ ...p, state: 'wait', sent: 0 }); });
    b.reading = false; ping(); pump();
  },
  retry() { for (const i of b.items) if (i.state === 'fail') { i.state = 'wait'; i.sent = 0; } ping(); pump(); },
  close() { b.open = false; ping(); },
  busy: () => b.items.some((i) => i.state === 'wait' || i.state === 'up'),
};
window.addEventListener('beforeunload', (e) => { if (uploads.busy()) e.preventDefault(); });
