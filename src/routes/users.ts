/**
 * /api/users — admin-only account management: list, create, promote/demote,
 * reset password, delete. A user can never delete or demote themselves (that
 * would risk removing the last admin).
 */
import { Hono } from 'hono';
import type { AppEnv } from '../middleware/auth';
import { hashPassword } from '../lib/hashing';
import {
  deleteUser,
  getUserByName,
  insertUser,
  listUsers,
  updateUserPassword,
  updateUserRole,
} from '../db/queries';
import { badRequest, forbidden, jsonError, notFound, serverError } from '../middleware/errors';

export const userRoutes = new Hono<AppEnv>();

userRoutes.use('*', async (c, next) => {
  // Auth middleware already ran; enforce admin for every /users call.
  const user = c.get('user');
  if (user?.role !== 'admin') return forbidden(c);
  await next();
});

userRoutes.get('/', async (c) => {
  try {
    const users = await listUsers(c.env.DB);
    return c.json({ users: users.map((u) => ({ id: u.id, username: u.username, role: u.role, created_at: u.created_at })) });
  } catch (e) {
    return serverError(c, e);
  }
});

userRoutes.post('/', async (c) => {
  try {
    const body = await c.req.json<{ username?: string; password?: string; role?: string }>();
    const username = (body.username ?? '').trim();
    const role = body.role === 'admin' ? 'admin' : 'viewer';
    if (username.length < 2) return badRequest(c, 'Username too short');
    if ((body.password ?? '').length < 6) return badRequest(c, 'Password must be at least 6 characters');
    if (await getUserByName(c.env.DB, username)) return badRequest(c, 'Username already taken');
    const user = await insertUser(c.env.DB, username, await hashPassword(body.password ?? ''), role);
    return c.json({ id: user.id, username: user.username, role: user.role });
  } catch (e) {
    return serverError(c, e);
  }
});

userRoutes.patch('/:id', async (c) => {
  try {
    const id = c.req.param('id');
    const me = c.get('user');
    const body = await c.req.json<{ role?: string; password?: string }>();
    if (body.role !== undefined) {
      const role = body.role === 'admin' ? 'admin' : 'viewer';
      if (me.id === id && role !== 'admin') return badRequest(c, 'You cannot demote yourself');
      await updateUserRole(c.env.DB, id, role);
    }
    if (body.password !== undefined) {
      if (body.password.length < 6) return badRequest(c, 'Password must be at least 6 characters');
      await updateUserPassword(c.env.DB, id, await hashPassword(body.password));
    }
    return c.json({ ok: true });
  } catch (e) {
    return serverError(c, e);
  }
});

userRoutes.delete('/:id', async (c) => {
  try {
    const id = c.req.param('id');
    if (c.get('user').id === id) return badRequest(c, 'You cannot delete your own account');
    const users = await listUsers(c.env.DB);
    if (users.length <= 1) return forbidden(c, 'Cannot delete the last account');
    const target = users.find((u) => u.id === id);
    if (!target) return notFound(c, 'User');
    if (target.role === 'admin' && users.filter((u) => u.role === 'admin').length <= 1) {
      return badRequest(c, 'Cannot delete the last admin');
    }
    await deleteUser(c.env.DB, id);
    return c.json({ ok: true });
  } catch (e) {
    return serverError(c, e);
  }
});
