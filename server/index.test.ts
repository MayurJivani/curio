import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { io, type Socket } from 'socket.io-client';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const port = 20000 + Math.floor(Math.random() * 20000);
const base = `http://127.0.0.1:${port}`;
const data = mkdtempSync(join(tmpdir(), 'curio-srv-'));
let srv: ChildProcess;
let client: Socket;

beforeAll(async () => {
  srv = spawn('node_modules/.bin/tsx', ['server/index.ts'], { env: { ...process.env, PORT: String(port), DATA_DIR: data }, stdio: 'ignore' });
  for (let i = 0; i < 100; i++) {
    if (await fetch(base + '/health').then(r => r.ok, () => false)) break;
    await new Promise(r => setTimeout(r, 100));
  }
  client = io(base, { transports: ['websocket'] });
}, 15_000);
afterAll(() => { client?.close(); srv?.kill(); rmSync(data, { recursive: true, force: true }); });

const emit = (event: string, payload: object) =>
  new Promise<{ ok: boolean; error?: string }>(r => client.emit(event, payload, r));

describe('server', () => {
  it('sends a content security policy', async () => {
    const csp = (await fetch(base + '/health')).headers.get('content-security-policy') ?? '';
    expect(csp).toContain("default-src 'self'");
    expect(csp).toContain("object-src 'none'");
    expect(csp).toContain("frame-ancestors 'self'");
  });

  it.skipIf(!existsSync('dist'))('answers a missing file with 404, not the app page', async () => {
    expect((await fetch(base + '/missing.png')).status).toBe(404);
    expect((await fetch(base + '/r/ABCD')).status).toBe(200);
  });

  it('stops answering room codes after ten wrong guesses on one connection', async () => {
    for (let i = 0; i < 10; i++) expect((await emit('watch', { code: 'ZZZZ' })).error).toBe('No sale with that room code');
    expect((await emit('watch', { code: 'ZZZZ' })).error).toMatch(/Too many wrong room codes/);
    expect((await emit('join', { code: 'ZZZZ', name: 'Ada' })).error).toMatch(/Too many wrong room codes/);
  });

  it('keeps a dropped seat mid-game and gives it back by token, or by name only while it is away', async () => {
    type Snap = { seat: number | null; game: { players: { hand: unknown[] }[] } | null; room: { members: { id: string; connected: boolean }[] } };
    const open: Socket[] = [];
    const dealer = () => {
      const s = io(base, { transports: ['websocket'], forceNew: true });
      open.push(s);
      const d = { s, snap: null as Snap | null, call: (ev: string, p: object = {}) => new Promise<any>(r => s.emit(ev, p, r)) };
      s.on('state', (x: Snap) => (d.snap = x));
      return d;
    };
    const until = async (fn: () => boolean) => { for (let i = 0; i < 100 && !fn(); i++) await new Promise(r => setTimeout(r, 20)); expect(fn()).toBe(true); };
    try {
      const [ada, bea, cy] = [dealer(), dealer(), dealer()];
      const a = await ada.call('create', { name: 'Ada', museum: 0 });
      const b = await bea.call('join', { code: a.code, name: 'Bea', museum: 1 });
      await cy.call('join', { code: a.code, name: 'Cy', museum: 2 });
      expect((await ada.call('start')).ok).toBe(true);
      await until(() => !!bea.snap?.game);
      const hand = JSON.stringify(bea.snap!.game!.players[bea.snap!.seat!].hand);

      // A connected seat cannot be taken by name.
      expect((await dealer().call('join', { code: a.code, name: 'bea' })).ok).toBe(false);

      bea.s.disconnect();
      await until(() => ada.snap!.room.members.some(m => m.id === b.id && !m.connected));

      const back = dealer();
      const r = await back.call('resume', { code: a.code, id: b.id, token: b.token });
      expect(r.ok).toBe(true);
      await until(() => JSON.stringify(back.snap?.game?.players[back.snap!.seat!]?.hand) === hand);
      expect(ada.snap!.room.members.find(m => m.id === b.id)!.connected).toBe(true);

      back.s.disconnect();
      await until(() => ada.snap!.room.members.some(m => m.id === b.id && !m.connected));
      const phone = dealer();
      const p = await phone.call('join', { code: a.code, name: 'BEA' });
      expect(p).toMatchObject({ ok: true, id: b.id, token: b.token });
      await until(() => JSON.stringify(phone.snap?.game?.players[phone.snap!.seat!]?.hand) === hand);
      expect((await dealer().call('join', { code: a.code, name: 'Dee' })).error).toMatch(/already started/);
    } finally {
      open.forEach(s => s.close());
    }
  });
});
