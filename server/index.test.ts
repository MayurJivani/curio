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
  srv = spawn('node_modules/.bin/tsx', ['server/index.ts'], { env: { ...process.env, PORT: String(port), DATA_DIR: data, CLAIM_MS: '1500' }, stdio: 'ignore' });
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

  it('keeps a dropped seat mid-game: the token resumes it, a name on a new device needs the host', async () => {
    type Snap = { me: string | null; seat: number | null; claims: { id: string; name: string }[]; game: { players: { hand: unknown[] }[] } | null; room: { members: { id: string; connected: boolean }[] } };
    const open: Socket[] = [];
    const dealer = () => {
      const s = io(base, { transports: ['websocket'], forceNew: true });
      open.push(s);
      const d = { s, snap: null as Snap | null, claimed: null as any, call: (ev: string, p: object = {}) => new Promise<any>(r => s.emit(ev, p, r)) };
      s.on('state', (x: Snap) => (d.snap = x));
      s.on('claimed', (x: unknown) => (d.claimed = x));
      return d;
    };
    const until = async (fn: () => boolean) => { for (let i = 0; i < 250 && !fn(); i++) await new Promise(r => setTimeout(r, 20)); expect(fn()).toBe(true); };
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
      const away = () => ada.snap!.room.members.some(m => m.id === b.id && !m.connected);
      await until(away);
      const seat = bea.snap!.seat!;
      const ask = async () => {
        const d = dealer();
        await d.call('watch', { code: a.code });
        expect(await d.call('join', { code: a.code, name: 'BEA' })).toEqual({ ok: true, pending: true });
        await until(() => ada.snap!.claims.some(c => c.id === b.id && c.name === 'Bea'));
        return d;
      };

      // A name alone parks a request: no seat, no token, no hand until the host answers.
      const phone = await ask();
      expect(phone.snap!.me).toBeNull();
      expect(phone.snap!.game!.players[seat].hand).toEqual([]);
      expect(cy.snap!.claims).toEqual([]);
      expect((await dealer().call('join', { code: a.code, name: 'Bea' })).error).toMatch(/already asking/);
      expect((await cy.call('claim', { id: b.id, allow: true })).error).toMatch(/Only the host/);

      // Deny, expiry and the seat reconnecting all end the request with a no.
      await ada.call('claim', { id: b.id, allow: false });
      await until(() => phone.claimed?.error === 'The host said no.');
      await until(() => ada.snap!.claims.length === 0);
      const slow = await ask();
      await until(() => /did not answer/.test(slow.claimed?.error));
      const late = await ask();
      const again = dealer();
      expect((await again.call('resume', { code: a.code, id: b.id, token: b.token })).ok).toBe(true);
      await until(() => /back at the table/.test(late.claimed?.error));
      again.s.disconnect();
      await until(away);

      // Allow: a fresh token with the same hand, and the old token is dead.
      const ok = await ask();
      await ada.call('claim', { id: b.id, allow: true });
      await until(() => ok.claimed?.ok === true);
      expect(ok.claimed).toMatchObject({ code: a.code, id: b.id });
      expect(ok.claimed.token).not.toBe(b.token);
      expect((await ok.call('resume', { code: a.code, id: b.id, token: ok.claimed.token })).ok).toBe(true);
      await until(() => JSON.stringify(ok.snap?.game?.players[seat]?.hand) === hand);
      expect((await dealer().call('resume', { code: a.code, id: b.id, token: b.token })).error).toMatch(/someone else/);

      // A dropped host by name: nobody is left to approve, so no request at all.
      ada.s.disconnect();
      await until(() => cy.snap!.room.members.some(m => m.id === a.id && !m.connected));
      expect((await dealer().call('join', { code: a.code, name: 'Ada' })).error).toMatch(/host is away/);
      expect((await dealer().call('join', { code: a.code, name: 'Dee' })).error).toMatch(/already started/);
    } finally {
      open.forEach(s => s.close());
    }
  }, 20_000);
});
