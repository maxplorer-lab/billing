/**
 * Auth middleware. The cookie only authenticates; role/authority always comes
 * from a fresh D1 read of the user row (hard rule inherited from the
 * workspace's other apps — token claims must never grant rights).
 */
import type { Context, Next } from 'hono';
import { getCookie } from 'hono/cookie';
import type { Env, Role } from '../types';
import { SESSION_COOKIE, verifySession } from '../lib/jwt';
import { forbidden, unauthorized } from './errors';

export interface AuthUser {
  id: string;
  username: string;
  role: Role;
}

/** Hono generic used by every route: bindings + the injected user variable. */
export type AppEnv = { Bindings: Env; Variables: { user: AuthUser } };

export async function currentUser(c: Context<AppEnv>): Promise<AuthUser | null> {
  const token = getCookie(c, SESSION_COOKIE);
  if (!token) return null;
  const payload = await verifySession(token, c.env.JWT_SECRET);
  if (!payload) return null;
  const row = await c.env.DB.prepare('SELECT id, username, role FROM users WHERE id = ?')
    .bind(payload.uid)
    .first<{ id: string; username: string; role: Role }>();
  return row ?? null;
}

export async function requireAuth(c: Context<AppEnv>, next: Next) {
  const user = await currentUser(c);
  if (!user) return unauthorized(c);
  c.set('user', user);
  await next();
}

export async function requireAdmin(c: Context<AppEnv>, next: Next) {
  const user = await currentUser(c);
  if (!user) return unauthorized(c);
  if (user.role !== 'admin') return forbidden(c);
  c.set('user', user);
  await next();
}
