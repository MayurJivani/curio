import { AnimatePresence, motion, MotionConfig } from 'motion/react';
import { lazy, Suspense, useEffect, useState, useSyncExternalStore } from 'react';
import { useCatalog } from './art';
import { Landing, MuseumPicker } from './Landing';
import { Lobby } from './Lobby';
import { bind, forget, remember, saved, send, socket, unbind, useSnapshot, type Reply } from './net';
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
  const [asking, setAsking] = useState(false); // kept here: JoinHere remounts while the snapshot reloads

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
    return <JoinHere code={code} started={!!s.game} taken={s.room.members.map(m => m.museum)} onJoined={() => setStatus('ok')} error={error} setError={setError} asking={asking} setAsking={setAsking} />;
  }
  return <>
    {s.game ? <Suspense fallback={<Notice title="Opening the doors…" />}><Saleroom s={s} /></Suspense> : <Lobby s={s} />}
    {s.claims?.[0] && <ClaimPrompt key={s.claims[0].id} {...s.claims[0]} />}
  </>;
}

// Host only: someone on a new device typed an away dealer's name and wants that seat back.
function ClaimPrompt({ id, name }: { id: string; name: string }) {
  const answer = (allow: boolean) => void send('claim', { id, allow });
  return (
    <motion.div initial={{ y: -12, opacity: 0 }} animate={{ y: 0, opacity: 1 }} role="alertdialog" aria-label={`${name} wants their seat back`}
      className="fixed inset-x-2 top-2 z-50 mx-auto flex max-w-md flex-wrap items-center gap-3 border border-ink bg-gallery px-3 py-2 text-sm shadow-[var(--shadow-lift)]">
      <span className="min-w-0 flex-1 font-semibold">{name} wants their seat back</span>
      <button className="btn btn-red" onClick={() => answer(true)}>Allow</button>
      <button className="btn" onClick={() => answer(false)}>Deny</button>
    </motion.div>
  );
}

function JoinHere({ code, started, taken, onJoined, error, setError, asking, setAsking }: { code: string; started: boolean; taken: number[]; onJoined: () => void; error: string; setError: (e: string) => void; asking: boolean; setAsking: (a: boolean) => void }) {
  const [name, setName] = useState(() => localStorage.getItem('curio:name') ?? '');
  const [museum, setMuseum] = useState(() => [0, 1, 2, 3, 4].find(i => !taken.includes(i)) ?? 0);
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    localStorage.setItem('curio:name', name.trim());
    unbind();
    let r = await send('join', { code, name, museum });
    if (r.ok && r.pending) {
      // An away seat by name: the host decides, and this device sees nothing private until then.
      setError('');
      setAsking(true);
      await bind('watch', { code });
      r = await new Promise<Reply>(res => {
        const done = (x: Reply) => { socket.off('claimed', done); socket.off('disconnect', lost); res(x); };
        const lost = () => done({ ok: false, error: 'The connection dropped. Try again.' });
        socket.on('claimed', done);
        socket.on('disconnect', lost);
      });
      setAsking(false);
      if (r.ok) unbind();
    }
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
        {asking && <p role="status" className="text-sm text-charcoal">Waiting for the host to let you back in…</p>}
        <button className="btn btn-red w-full" disabled={asking}><Icon name="gavel" />Take a seat</button>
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
