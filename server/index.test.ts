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
});
