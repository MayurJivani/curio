import { AnimatePresence, motion, MotionConfig } from 'motion/react';
import { lazy, Suspense, useEffect, useState, useSyncExternalStore } from 'react';
import { useCatalog } from './art';
import { Landing, MuseumPicker } from './Landing';
import { Lobby } from './Lobby';
import { bind, forget, remember, saved, send, unbind, useSnapshot } from './net';
import { ClubLabel, Icon, Wordmark } from './ui';

const Saleroom = lazy(() => import('./Saleroom').then(m => ({ default: m.Saleroom })));

const subs = new Set<() => void>();
export function navigate(to: string) {
  history.pushState(null, '', to);
  subs.forEach(f => f());
  scrollTo(0, 0);
}
addEventListener('popstate', () => subs.forEach(f => f()));
const usePath = () => useSyncExternalStore(cb => (subs.add(cb), () => subs.delete(cb)), () => location.pathname);

export function App() {
  const path = usePath();
  useCatalog();
  const m = path.match(/^\/r\/([A-Za-z]{4})(\/table)?\/?$/);
  return (
    <MotionConfig reducedMotion="user">
      <AnimatePresence mode="wait">
        <motion.div key={m ? `room-${m[1]}-${!!m[2]}` : 'home'} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.25 }}>
          {m ? <Room code={m[1].toUpperCase()} table={!!m[2]} /> : <Landing />}
        </motion.div>
      </AnimatePresence>
    </MotionConfig>
  );
}

function Room({ code, table }: { code: string; table: boolean }) {
  const s = useSnapshot();
  const [status, setStatus] = useState<'binding' | 'guest' | 'ok' | 'missing'>('binding');
  const [error, setError] = useState('');

  useEffect(() => {
    let live = true;
    (async () => {
      const seat = saved(code);
      if (!table && seat) {
        const r = await bind('resume', { code, ...seat });
        if (!live) return;
        if (r.ok) return setStatus('ok');
        if (/No sale/.test(r.error)) { forget(code); return setStatus('missing'); }
        forget(code);
      }
      // Not seated (or the table display): watch the public state.
      const r = await bind('watch', { code });
      if (!live) return;
      if (!r.ok) return setStatus('missing');
      setStatus(table ? 'ok' : 'guest');
    })();
    return () => { live = false; unbind(); };
  }, [code, table]);

  if (status === 'missing') return <Notice title="No sale by that code" body="The room may have closed, or the code is mistyped." action={<button className="btn" onClick={() => navigate('/')}>Back to the entrance</button>} />;
  if (!s || status === 'binding') return <Notice title="Opening the doors…" />;
  if (status === 'guest' && !s.me) {
    if (s.game && s.room.members.every(m => m.connected)) return <Notice title="This sale is under way" body="Seats are taken. You can still watch the table." action={<button className="btn" onClick={() => navigate(`/r/${code}/table`)}>Watch the table</button>} />;
    return <JoinHere code={code} started={!!s.game} taken={s.room.members.map(m => m.museum)} onJoined={() => setStatus('ok')} error={error} setError={setError} />;
  }
  return s.game ? <Suspense fallback={<Notice title="Opening the doors…" />}><Saleroom s={s} /></Suspense> : <Lobby s={s} />;
}

function JoinHere({ code, started, taken, onJoined, error, setError }: { code: string; started: boolean; taken: number[]; onJoined: () => void; error: string; setError: (e: string) => void }) {
  const [name, setName] = useState(() => localStorage.getItem('curio:name') ?? '');
  const [museum, setMuseum] = useState(() => [0, 1, 2, 3, 4].find(i => !taken.includes(i)) ?? 0);
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    localStorage.setItem('curio:name', name.trim());
    unbind();
    const r = await send('join', { code, name, museum });
    if (!r.ok) {
      setError(r.error);
      await bind('watch', { code });
      return;
    }
    remember(code, r.id, r.token);
    await bind('resume', { code, id: r.id, token: r.token });
    onJoined();
  }
  return (
    <Notice title={`Sale ${code}`} body={started ? 'The sale is under way. Enter the name you joined with to take your seat back.' : 'Take a seat. Your phone becomes your private paddle.'}>
      <form onSubmit={submit} className="mt-6 w-full max-w-sm space-y-4 text-left">
        <label className="block">
          <span className="mb-1 block text-sm text-charcoal">Your name</span>
          <input className="field" value={name} onChange={e => setName(e.target.value)} maxLength={18} required autoFocus />
        </label>
        {!started && <MuseumPicker value={museum} onChange={setMuseum} taken={taken} />}
        {error && <p role="alert" className="text-sm text-vermilion-deep">{error}</p>}
        <button className="btn btn-red w-full"><Icon name="gavel" />Take a seat</button>
        <ClubLabel join onName={n => { setName(n.slice(0, 18)); localStorage.setItem('curio:name', n.slice(0, 18)); }} />
      </form>
    </Notice>
  );
}

function Notice({ title, body, action, children }: { title: string; body?: string; action?: React.ReactNode; children?: React.ReactNode }) {
  return (
    <main className="flex min-h-dvh flex-col items-center justify-center px-4 text-center">
      <a href="/" onClick={e => { e.preventDefault(); navigate('/'); }} className="mb-10"><Wordmark className="text-4xl" /></a>
      <h1 className="display text-5xl text-balance">{title}</h1>
      {body && <p className="serif mt-3 max-w-[40ch] text-lg text-charcoal">{body}</p>}
      {action && <div className="mt-6">{action}</div>}
      {children}
    </main>
  );
}
