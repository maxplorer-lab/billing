/**
 * /api/auth + /api/setup. First-run bootstrap: when no user exists the setup
 * screen may create the first (admin) account — afterwards /setup refuses and
 * admin management happens through /api/users.
 */
import { Hono } from 'hono';
import { setCookie, deleteCookie } from 'hono/cookie';
import type { AppEnv } from '../middleware/auth';
import { SESSION_COOKIE, SESSION_TTL_SECONDS, signSession } from '../lib/jwt';
import { hashPassword, verifyPassword } from '../lib/hashing';
import { getUserByName, hasAnyUser, insertUser } from '../db/queries';
import { badRequest, forbidden, jsonError, serverError } from '../middleware/errors';

export const authRoutes = new Hono<AppEnv>();

authRoutes.post('/setup', async (c) => {
  try {
    if (await hasAnyUser(c.env.DB)) return forbidden(c, 'Setup already completed');
    const body = await c.req.json<{ username?: string; password?: string }>();
    const username = (body.username ?? '').trim();
    const password = body.password ?? '';
    if (username.length < 2) return badRequest(c, 'Username too short');
    if (password.length < 6) return badRequest(c, 'Password must be at least 6 characters');
    const user = await insertUser(c.env.DB, username, await hashPassword(password), 'admin');
    await setSessionCookie(c, user.id, user.username, user.role);
    return c.json({ id: user.id, username: user.username, role: user.role });
  } catch (e) {
    return serverError(c, e);
  }
});

authRoutes.post('/login', async (c) => {
  try {
    const body = await c.req.json<{ username?: string; password?: string }>();
    const user = await getUserByName(c.env.DB, (body.username ?? '').trim());
    if (!user || !(await verifyPassword(body.password ?? '', user.password_hash))) {
      return jsonError(c, 401, 'Invalid username or password');
    }
    await setSessionCookie(c, user.id, user.username, user.role);
    return c.json({ id: user.id, username: user.username, role: user.role });
  } catch (e) {
    return serverError(c, e);
  }
});

authRoutes.post('/logout', (c) => {
  deleteCookie(c, SESSION_COOKIE, { path: '/' });
  return c.json({ ok: true });
});

authRoutes.get('/setup-status', async (c) => {
  try {
    return c.json({ needsSetup: !(await hasAnyUser(c.env.DB)) });
  } catch (e) {
    return serverError(c, e);
  }
});

async function setSessionCookie(
  c: Parameters<typeof setCookie>[0],
  uid: string,
  username: string,
  role: 'admin' | 'viewer',
) {
  const token = await signSession(
    { uid, username, role, exp: Math.floor(Date.now() / 1000) + SESSION_TTL_SECONDS },
    c.env.JWT_SECRET,
  );
  // Secure exactly when the app is served over https: a Secure cookie is
  // silently dropped by browsers on the office LAN (http://192.168.x.x:8787),
  // so every request after login came back 401 — but on a live Cloudflare
  // deployment (https only) it must be Secure. Deriving it from the request
  // scheme keeps both working from one code path.
  setCookie(c, SESSION_COOKIE, token, {
    path: '/',
    httpOnly: true,
    sameSite: 'Lax',
    secure: new URL(c.req.url).protocol === 'https:',
    maxAge: SESSION_TTL_SECONDS,
  });
}
