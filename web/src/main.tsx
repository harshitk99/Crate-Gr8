import { AnimatePresence, motion, MotionConfig } from 'motion/react';
import { StrictMode, useCallback, useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { Auth } from './Auth';
import { api, Toasts, type User } from './lib';
import { SharePage } from './SharePage';
import './styles.css';
import { spring } from './ui';

function Root() {
  const slug = /^\/s\/([^/]+)/.exec(location.pathname)?.[1];
  const [user, setUser] = useState<User | null | undefined>(undefined), [toast, setToast] = useState<{ id: number; text: string; undo?: () => void } | null>(null), timer = useRef(0);
  const say = useCallback((text: string, undo?: () => void) => { clearTimeout(timer.current); setToast({ id: Date.now(), text, undo }); timer.current = window.setTimeout(() => setToast(null), undo ? 7000 : 3200); }, []);
  useEffect(() => { if (!slug) api('/me').then(setUser, () => setUser(null)); }, [slug]);
  return (
    <MotionConfig reducedMotion="user"><Toasts.Provider value={say}>
      {slug ? <SharePage slug={slug} /> : user === undefined ? null : user ? <App user={user} setUser={setUser} /> : <Auth done={setUser} />}
      <div className="toasts" role="status"><AnimatePresence mode="popLayout">{toast && <motion.div key={toast.id} className="toast" initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: 16 }} transition={spring}>{toast.text}{toast.undo && <button onClick={() => { toast.undo!(); setToast(null); }}>Undo</button>}</motion.div>}</AnimatePresence></div>
    </Toasts.Provider></MotionConfig>
  );
}
createRoot(document.getElementById('root')!).render(<StrictMode><Root /></StrictMode>);
