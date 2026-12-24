import { useEffect, useState } from 'react';
import { api, type User } from './lib';
import { Logo } from './ui';

export function Auth({ done }: { done: (u: User) => void }) {
  const [mode, setMode] = useState<'signup' | 'login'>('signup'), [open, setOpen] = useState(true), [err, setErr] = useState(''), [busy, setBusy] = useState(false);
  useEffect(() => { api('/config').then((c) => { setOpen(c.signup); if (!c.signup) setMode('login'); }, () => {}); }, []);
  const submit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault(); setErr(''); setBusy(true);
    try { done(await api(`/${mode}`, 'POST', Object.fromEntries(new FormData(e.currentTarget)))); } catch (x: any) { setErr(x.message); setBusy(false); }
  };
  const isNew = mode === 'signup';
  return (
    <main className="auth">
      <div className="auth-bars" aria-hidden>{Array.from({ length: 64 }, (_, i) => <i key={i} style={{ '--c': `var(--c${[1, 2, 3, 4, 5, 6, 7, 8][Math.floor(i / 8)]})`, height: `${18 + 70 * Math.abs(Math.sin(i * 0.9) * Math.cos(i * 0.23 + 0.6))}%` } as any} />)}</div>
      <form className="auth-card" onSubmit={submit}>
        <Logo />
        <h1>{isNew ? 'Drop a folder. Get a sorted catalogue.' : 'Welcome back'}</h1>
        <p>{isNew ? 'Beats filed by month, artist and genre, ready to send as one link.' : 'Sign in to your beats.'}</p>
        {isNew && <label>Producer name<input name="name" autoComplete="nickname" required maxLength={60} /></label>}
        <label>Email<input name="email" type="email" autoComplete="email" required /></label>
        <label>Password<input name="password" type="password" autoComplete={isNew ? 'new-password' : 'current-password'} minLength={isNew ? 8 : undefined} required />{isNew && <small>At least 8 characters</small>}</label>
        {err && <p className="err" role="alert">{err}</p>}
        <button className="btn primary block" disabled={busy}>{isNew ? 'Create account' : 'Sign in'}</button>
        {open && <button type="button" className="link" onClick={() => { setMode(isNew ? 'login' : 'signup'); setErr(''); }}>{isNew ? 'I already have an account' : 'Create an account'}</button>}
      </form>
    </main>
  );
}
