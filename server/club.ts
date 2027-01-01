import { randomBytes } from 'node:crypto';
import { Router, type Request } from 'express';
import { createClubSso, STATE_COOKIE } from './club-sso.js';

// Curio has no accounts: a Club sign-in only remembers { sub, name } so the entry form can fill the name in.
const SESSION_COOKIE = 'curio_club';
const DAY = 86_400_000;
const RETURN_COOKIE = 'curio_club_return';
// Only a room path survives the round trip, so the return cannot become an open redirect.
const back = (p: unknown) => (typeof p === 'string' && /^\/r\/[A-Za-z]{4}$/.test(p) ? p : '/');

const cookie = (req: Pick<Request, 'headers'>, name: string) =>
  req.headers.cookie?.split(/;\s*/).find(c => c.startsWith(`${name}=`))?.slice(name.length + 1);

// shortcut: sessions live in memory and vanish on restart (the name stays in localStorage), move to DATA_DIR if that matters.
const sessions = new Map<string, { sub: string; name: string; exp: number }>();
const session = (req: Pick<Request, 'headers'>) => {
  const s = sessions.get(cookie(req, SESSION_COOKIE) ?? '');
  return s && s.exp > Date.now() ? s : undefined;
};
// The Club account behind a request (a socket handshake), so a dealer can reclaim an away seat with it.
export const clubSub = (req: Pick<Request, 'headers'>) => session(req)?.sub;

export function clubRoutes(o: { publicUrl: string; clubUrl?: string; fetchKeys?: () => Promise<unknown> }) {
  const club = createClubSso({ client: 'curio', ...o });
  const secure = (req: Request) => req.secure || req.get('x-forwarded-proto') === 'https' || o.publicUrl.startsWith('https:');
  const router = Router();

  router.get('/auth/club/start', (req, res) => {
    const { url, state } = club.start();
    const opts = { httpOnly: true, secure: secure(req), sameSite: 'lax', maxAge: 600_000, path: '/auth/club' } as const;
    res.cookie(STATE_COOKIE, state, opts);
    res.cookie(RETURN_COOKIE, back(req.query.return), opts);
    res.redirect(url);
  });

  router.get('/auth/club/callback', async (req, res) => {
    res.clearCookie(STATE_COOKIE, { path: '/auth/club' });
    res.clearCookie(RETURN_COOKIE, { path: '/auth/club' });
    try {
      const { sub, name } = await club.finish(req.query, cookie(req, STATE_COOKIE));
      const now = Date.now();
      for (const [k, s] of sessions) if (s.exp < now) sessions.delete(k);
      const id = randomBytes(24).toString('base64url');
      sessions.set(id, { sub, name: name ?? '', exp: now + 30 * DAY });
      res.cookie(SESSION_COOKIE, id, { httpOnly: true, secure: secure(req), sameSite: 'lax', maxAge: 30 * DAY, path: '/' });
      res.redirect(back(decodeURIComponent(cookie(req, RETURN_COOKIE) ?? '')));
    } catch (e) {
      console.warn('club sign-in failed:', e instanceof Error ? e.message : e);
      res.redirect('/?club=failed');
    }
  });

  router.get('/api/club/me', (req, res) => {
    res.set('cache-control', 'no-store');
    res.json({ name: session(req)?.name ?? null });
  });

  return router;
}
