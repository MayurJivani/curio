import { generateKeyPairSync, randomUUID, sign } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import express from 'express';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { clubRoutes, clubSub } from './club';

const { privateKey, publicKey } = generateKeyPairSync('ed25519');
const b64 = (o: object) => Buffer.from(JSON.stringify(o)).toString('base64url');
function token(claims: object) {
  const body = `${b64({ alg: 'EdDSA', kid: 'k1' })}.${b64(claims)}`;
  return `${body}.${sign(null, Buffer.from(body), privateKey).toString('base64url')}`;
}

let base = '';
let server: ReturnType<express.Express['listen']>;
beforeAll(async () => {
  const app = express().use(clubRoutes({
    publicUrl: 'http://localhost:4431',
    fetchKeys: async () => ({ keys: [{ ...publicKey.export({ format: 'jwk' }), kid: 'k1' }] }),
  }));
  await new Promise<void>(r => { server = app.listen(0, () => r()); });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => { server.close(); });

const get = (path: string, cookie = '') => fetch(base + path, { redirect: 'manual', headers: { cookie } });

async function begin() {
  const res = await get('/auth/club/start');
  const url = new URL(res.headers.get('location')!);
  expect(url.origin + url.pathname).toBe('https://club.futile.studio/sso/authorize');
  expect(url.searchParams.get('client')).toBe('curio');
  expect(url.searchParams.get('redirect_uri')).toBe('http://localhost:4431/auth/club/callback');
  const set = res.headers.get('set-cookie')!;
  expect(set).toMatch(/HttpOnly/i);
  expect(set).toMatch(/Path=\/auth\/club/);
  return url.searchParams.get('state')!;
}

const claims = (state: string) => {
  const now = Math.floor(Date.now() / 1000);
  return { iss: 'https://club.futile.studio', aud: 'curio', sub: randomUUID(), email: 'p@x.dev', name: 'Peggy G', nonce: state, iat: now, exp: now + 120, jti: randomUUID() };
};

describe('club sign-in', () => {
  it('keeps the Club name in a session after a valid callback', async () => {
    const state = await begin();
    const cb = await get(`/auth/club/callback?state=${state}&token=${token(claims(state))}`, `club_sso_state=${state}`);
    expect(cb.status).toBe(302);
    expect(cb.headers.get('location')).toBe('/');
    const session = cb.headers.getSetCookie().find(c => c.startsWith('curio_club='))!.split(';')[0];
    expect(await (await get('/api/club/me', session)).json()).toEqual({ name: 'Peggy G' });
    expect(await (await get('/api/club/me')).json()).toEqual({ name: null });
  });

  it('trusts a Club account for a seat only from a server session, never a cookie the page could write', async () => {
    const state = await begin();
    const c = claims(state);
    const cb = await get(`/auth/club/callback?state=${state}&token=${token(c)}`, `club_sso_state=${state}`);
    const session = cb.headers.getSetCookie().find(x => x.startsWith('curio_club='))!.split(';')[0];
    expect(clubSub({ headers: { cookie: session } })).toBe(c.sub);
    for (const forged of [b64({ sub: c.sub, name: c.name }), encodeURIComponent(JSON.stringify({ sub: c.sub, name: c.name })), c.sub, `${session.slice(11)}x`])
      expect(clubSub({ headers: { cookie: `curio_club=${forged}` } })).toBeUndefined();
  });

  it('rejects a callback whose state does not match the cookie', async () => {
    const state = await begin();
    const cb = await get(`/auth/club/callback?state=${state}&token=${token(claims(state))}`, 'club_sso_state=someone-elses-state');
    expect(cb.headers.get('location')).toBe('/?club=failed');
    expect(cb.headers.getSetCookie().some(c => c.startsWith('curio_club='))).toBe(false);
  });

  it('returns to the room the sign-in started from, and nowhere else', async () => {
    const back = async (ret: string) => {
      const state = await begin();
      return (await get(`/auth/club/callback?state=${state}&token=${token(claims(state))}`, `club_sso_state=${state}; curio_club_return=${ret}`)).headers.get('location');
    };
    expect(await back('%2Fr%2FKDRT')).toBe('/r/KDRT');
    expect(await back('%2F%2Fevil.com')).toBe('/');
  });

  it('rejects a token signed by another key', async () => {
    const state = await begin();
    const other = generateKeyPairSync('ed25519').privateKey;
    const body = `${b64({ alg: 'EdDSA', kid: 'k1' })}.${b64(claims(state))}`;
    const forged = `${body}.${sign(null, Buffer.from(body), other).toString('base64url')}`;
    const cb = await get(`/auth/club/callback?state=${state}&token=${forged}`, `club_sso_state=${state}`);
    expect(cb.headers.get('location')).toBe('/?club=failed');
  });
});
