/**
 * /api/clients — CRUD. Reads are open to every signed-in user (viewers must
 * see data and exports, spec §4); mutations are admin-only. Hard delete is
 * blocked while the client still owns projects (soft-archive rule).
 */
import { Hono } from 'hono';
import type { AppEnv } from '../middleware/auth';
import {
  countProjectsForClient,
  deleteClient,
  getClient,
  insertClient,
  listClients,
  updateClient,
} from '../db/queries';
import { badRequest, forbidden, notFound, serverError } from '../middleware/errors';

export const clientRoutes = new Hono<AppEnv>();

clientRoutes.get('/', async (c) => {
  try {
    return c.json({ clients: await listClients(c.env.DB) });
  } catch (e) {
    return serverError(c, e);
  }
});

clientRoutes.post('/', async (c) => {
  if (c.get('user')?.role !== 'admin') return forbidden(c);
  try {
    const body = await c.req.json<{ name?: string }>();
    const name = (body.name ?? '').trim();
    if (name === '') return badRequest(c, 'Client name is required');
    return c.json({ client: await insertClient(c.env.DB, name) }, 201);
  } catch (e) {
    return serverError(c, e);
  }
});

clientRoutes.patch('/:id', async (c) => {
  if (c.get('user')?.role !== 'admin') return forbidden(c);
  try {
    const id = c.req.param('id');
    if (!(await getClient(c.env.DB, id))) return notFound(c, 'Client');
    const body = await c.req.json<{ name?: string }>();
    const name = (body.name ?? '').trim();
    if (name === '') return badRequest(c, 'Client name is required');
    await updateClient(c.env.DB, id, name);
    return c.json({ ok: true });
  } catch (e) {
    return serverError(c, e);
  }
});

clientRoutes.delete('/:id', async (c) => {
  if (c.get('user')?.role !== 'admin') return forbidden(c);
  try {
    const id = c.req.param('id');
    const client = await getClient(c.env.DB, id);
    if (!client) return notFound(c, 'Client');
    if ((await countProjectsForClient(c.env.DB, id)) > 0) {
      return badRequest(c, 'This client still has sites. Remove or archive them first.');
    }
    await deleteClient(c.env.DB, id);
    return c.json({ ok: true });
  } catch (e) {
    return serverError(c, e);
  }
});
