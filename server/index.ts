import express from 'express';
import { createServer } from 'node:http';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, extname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Server, type Socket } from 'socket.io';
import { RuleError, type Action } from '../shared/engine.ts';
import { cachedImage } from './art/images.ts';
import { clubRoutes, clubSub } from './club.ts';
import type { Artwork } from './art/providers.ts';
import { Claim, Rooms, type Member, type Room } from './rooms.ts';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const PORT = Number(process.env.PORT ?? 4431);
const DATA = process.env.DATA_DIR ?? join(root, 'data');
const catalog: { artists: { index: number; name: string; works: Artwork[] }[] } =
  JSON.parse(readFileSync(join(root, 'server/art/catalog.json'), 'utf8'));
const works = new Map(catalog.artists.flatMap(a => a.works.map(w => [w.id, w] as const)));
const rooms = new Rooms(DATA, catalog);

const app = express();
app.disable('x-powered-by');
app.use((_req, res, next) => {
  res.set({
    // blob: in script-src is for Knock's AudioWorklet module; data: covers the favicon, paper grain and inlined fonts.
    'content-security-policy': "default-src 'self'; script-src 'self' blob:; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'self'",
    'x-content-type-options': 'nosniff',
    'referrer-policy': 'strict-origin-when-cross-origin',
  });
  next();
});
app.use(clubRoutes({ publicUrl: process.env.PUBLIC_URL ?? `http://localhost:${PORT}`, clubUrl: process.env.CLUB_URL || undefined }));
app.get('/health', (_req, res) => { res.json({ ok: true, rooms: rooms.rooms.size }); });
app.get('/api/catalog', (_req, res) => {
  res.set('cache-control', 'public, max-age=3600');
  res.json(catalog.artists.map(a => ({
    index: a.index, name: a.name,
    works: a.works.map(({ id, title, artist, date, width, height, medium, department, sourceUrl, license, provider }) =>
      ({ id, title, artist, date, width, height, medium, department, sourceUrl, license, provider })),
  })));
});
app.get('/img/:id/:size', async (req, res) => {
  const w = works.get(req.params.id);
  if (!w) { res.status(404).end(); return; }
  try {
    // Museum originals reach 9 MB; the table shows a ~1000-1700px rendition and links to the original record.
    const display = w.provider === 'aic' ? w.imageUrl : w.provider === 'cma' ? w.imageUrl.replace('_print.', '_web.') : w.thumbnailUrl ?? w.imageUrl;
    const { file, type } = await cachedImage(req.params.size === 'thumb' ? w.thumbnailUrl ?? w.imageUrl : display, join(DATA, 'images'));
    res.set({ 'content-type': type, 'cache-control': 'public, max-age=31536000, immutable' });
    res.sendFile(file);
  } catch {
    res.status(502).end();
  }
});
const dist = join(root, 'dist');
if (existsSync(dist)) {
  app.use(express.static(dist, { index: false, maxAge: '1h' }));
  app.get(/^\/(?!api|img|socket\.io).*/, (req, res, next) => {
    if (extname(req.path)) return next(); // a missing file stays a 404, not index.html
    res.sendFile(join(dist, 'index.html'));
  });
}

const http = createServer(app);
const io = new Server(http, { cors: { origin: false }, maxHttpBufferSize: 16_000 });
const live = new Map<string, number>(); // member id -> open sockets
// Name claims on away seats waiting for the host, by seat id.
// shortcut: in memory, a restart drops pending asks and the dealer asks again; persist if that ever matters.
const CLAIM_MS = Number(process.env.CLAIM_MS) || 120_000; // env only so tests need not wait two minutes
const claims = new Map<string, { code: string; name: string; sock: Socket; timer: NodeJS.Timeout }>();

async function broadcast(r: Room) {
  for (const s of await io.in(r.code).fetchSockets()) {
    const me: string | null = s.data.member ?? null;
    // Only whoever holds the gavel now sees who is asking for a seat back.
    const asks = me && me === r.host ? [...claims].filter(([, c]) => c.code === r.code).map(([id, c]) => ({ id, name: c.name })) : [];
    s.emit('state', { ...rooms.snapshot(r, me), claims: asks });
  }
}

// Ends a claim and tells the asking device the answer.
function settle(id: string, res: object) {
  const c = claims.get(id);
  if (!c) return;
  clearTimeout(c.timer);
  claims.delete(id);
  c.sock.emit('claimed', res);
  const r = rooms.rooms.get(c.code);
  if (r) void broadcast(r);
}

function online(r: Room, id: string, delta: number) {
  const n = (live.get(id) ?? 0) + delta;
  n > 0 ? live.set(id, n) : live.delete(id);
  const m = r.members.find(x => x.id === id);
  if (m) m.connected = n > 0;
  if (m?.connected) settle(id, { ok: false, error: 'That dealer is back at the table.' });
}

type Ack = (res: { ok: true; [k: string]: unknown } | { ok: false; error: string }) => void;

io.on('connection', (socket: Socket) => {
  let budget = 30;
  let misses = 0;
  // shortcut: counted per socket, so a reconnect resets it; key on the client IP if guessing shows up in logs.
  const find = (code: unknown) => {
    if (misses >= 10) throw new RuleError('Too many wrong room codes. Reload the page to try again.');
    try { return rooms.get(code as string); } catch (e) { misses++; throw e; }
  };
  const refill = setInterval(() => (budget = Math.min(30, budget + 10)), 1000);

  const bind = (r: Room, member: string | null) => {
    const prev = socket.data.code && rooms.rooms.get(socket.data.code);
    if (prev) {
      if (prev === r && socket.data.member === member) return;
      socket.leave(prev.code);
      if (socket.data.member) online(prev, socket.data.member, -1);
    }
    socket.data.code = r.code;
    socket.data.member = member;
    socket.join(r.code);
    if (member) online(r, member, +1);
  };
  const handle = (event: string, fn: (p: any) => object | Promise<object>) =>
    socket.on(event, async (payload: unknown, ack?: Ack) => {
      const reply: Ack = typeof ack === 'function' ? ack : () => {};
      if (--budget < 0) return reply({ ok: false, error: 'Slow down a little' });
      try {
        reply({ ok: true, ...(await fn(payload ?? {})) });
      } catch (e) {
        reply({ ok: false, error: e instanceof RuleError ? e.message : 'Something went wrong at the house' });
        if (!(e instanceof RuleError)) console.error(event, e);
      }
    });
  const withdraw = () => { for (const [id, c] of claims) if (c.sock === socket) settle(id, { ok: false, error: 'Request withdrawn.' }); };
  // A name alone never opens a seat: park the ask until the host allows or denies it.
  const ask = async (r: Room, seat: Member) => {
    if (!r.members.find(x => x.id === r.host)?.connected) throw new RuleError('The host is away, so nobody can let you back in yet. Try again in a minute.');
    if (claims.has(seat.id)) throw new RuleError('Someone is already asking for that seat');
    withdraw();
    const timer = setTimeout(() => settle(seat.id, { ok: false, error: 'The host did not answer. Try again.' }), CLAIM_MS);
    claims.set(seat.id, { code: r.code, name: seat.name, sock: socket, timer });
    await broadcast(r);
    return { pending: true };
  };
  const mine = () => {
    const r = rooms.get(socket.data.code);
    const m = r.members.find(x => x.id === socket.data.member);
    if (!m) throw new RuleError('Join the room first');
    return { r, m };
  };

  handle('create', async ({ name, museum }) => {
    const { r, m } = rooms.create(name, museum, clubSub(socket.handshake));
    bind(r, m.id);
    await broadcast(r);
    return { code: r.code, id: m.id, token: m.token };
  });
  handle('join', async ({ code, name, museum }) => {
    const r = find(code);
    let m: Member;
    try { m = rooms.join(code, name, museum, clubSub(socket.handshake)); } catch (e) {
      if (e instanceof Claim) return ask(r, e.seat);
      throw e;
    }
    bind(r, m.id);
    await broadcast(r);
    return { code: r.code, id: m.id, token: m.token };
  });
  handle('resume', async ({ code, id, token }) => {
    find(code);
    const { r, m } = rooms.auth(code, id, token);
    bind(r, m.id);
    await broadcast(r);
    return { code: r.code, id: m.id };
  });
  handle('watch', async ({ code }) => {
    const r = find(code);
    bind(r, null);
    socket.emit('state', rooms.snapshot(r, null));
    return { code: r.code };
  });
  handle('museum', async ({ museum }) => { const { r, m } = mine(); rooms.setMuseum(r, m, museum); await broadcast(r); return {}; });
  handle('host', async ({ to }) => { const { r, m } = mine(); rooms.setHost(r, m, to); await broadcast(r); return {}; });
  handle('remove', async ({ id }) => {
    const { r, m } = mine();
    rooms.remove(r, m, id);
    settle(id, { ok: false, error: 'The host cleared that seat. Join again.' });
    await broadcast(r);
    return {};
  });
  handle('claim', async ({ id, allow }) => {
    const { r, m } = mine();
    if (r.host !== m.id) throw new RuleError('Only the host can let a dealer back in');
    const c = claims.get(id), seat = r.members.find(x => x.id === id);
    if (!c || c.code !== r.code || !seat) throw new RuleError('Nobody is asking for that seat');
    settle(id, allow === true ? { ok: true, code: r.code, id, token: rooms.reissue(r, seat) } : { ok: false, error: 'The host said no.' });
    return {};
  });
  handle('start', async () => { const { r, m } = mine(); rooms.start(r, m); await broadcast(r); return {}; });
  handle('rematch', async () => { const { r, m } = mine(); rooms.rematch(r, m); await broadcast(r); return {}; });
  handle('leave', async () => {
    const { r, m } = mine();
    rooms.leave(r, m);
    online(r, m.id, -1);
    socket.leave(r.code);
    socket.data.code = socket.data.member = undefined;
    await broadcast(r);
    return {};
  });
  handle('act', async ({ action, nonce }: { action: Action; nonce?: string }) => {
    const { r, m } = mine();
    if (!action || typeof action.t !== 'string') throw new RuleError('Unreadable action');
    if (rooms.act(r, m, action, typeof nonce === 'string' ? nonce.slice(0, 40) : undefined)) await broadcast(r);
    return {};
  });

  socket.on('disconnect', () => {
    clearInterval(refill);
    withdraw();
    const { code, member } = socket.data;
    if (!code || !member) return;
    const r = rooms.rooms.get(code);
    if (!r) return;
    online(r, member, -1);
    void broadcast(r);
    setTimeout(() => { if (rooms.rooms.get(code) === r && rooms.migrateHost(r)) void broadcast(r); }, 20_000);
  });
});

setInterval(() => {
  for (const r of rooms.rooms.values()) {
    try { if (rooms.expire(r)) void broadcast(r); } catch (e) { console.error('expire', r.code, e); }
  }
}, 500).unref();

const shutdown = () => { rooms.flush(); process.exit(0); };
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);

http.listen(PORT, () => console.log(`curio on :${PORT}`));
