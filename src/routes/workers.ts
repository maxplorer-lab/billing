/**
 * /api/workers — the global onboarded-workers pool.
 * Workers carry a full ISO country (dropdown-validated), a city and an
 * internal-only source flag (direct / recruiter). Admin-only writes,
 * viewer-readable.
 */
import { Hono } from 'hono';
import type { AppEnv } from '../middleware/auth';
import { badRequest, forbidden, serverError } from '../middleware/errors';
import { deleteWorker, getWorker, insertWorker, listWorkers, renameWorkerEverywhere, updateWorker } from '../db/queries';
import { isValidCountryCode } from '../lib/countries';

export const workerRoutes = new Hono<AppEnv>();

const SOURCES = ['direct', 'recruiter'] as const;
type Source = (typeof SOURCES)[number];

function parseWorkerBody(raw: Record<string, unknown>) {
  const name = typeof raw.name === 'string' ? raw.name.trim() : '';
  const city = typeof raw.city === 'string' ? raw.city.trim() : '';
  const country_code = typeof raw.country_code === 'string' ? raw.country_code.trim().toUpperCase() : '';
  const source = SOURCES.includes(raw.source as Source) ? (raw.source as Source) : 'direct';
  const source_note = source === 'recruiter' && typeof raw.source_note === 'string' ? raw.source_note.trim() : '';
  if (!name || !isValidCountryCode(country_code)) return null;
  return { name, city, countryCode: country_code, source, sourceNote: source_note };
}

workerRoutes.get('/', async (c) => {
  try {
    const activeOnly = c.req.query('active') === '1';
    return c.json({ workers: await listWorkers(c.env.DB, { activeOnly }) });
  } catch (e) {
    return serverError(c, e);
  }
});

workerRoutes.post('/', async (c) => {
  if (c.get('user')?.role !== 'admin') return forbidden(c, 'Viewers cannot manage workers');
  try {
    const raw = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
    const body = parseWorkerBody(raw);
    if (!body) return badRequest(c, 'name and a valid ISO country are required');
    return c.json({ worker: await insertWorker(c.env.DB, body) }, 201);
  } catch (e) {
    return serverError(c, e);
  }
});

workerRoutes.put('/:id', async (c) => {
  if (c.get('user')?.role !== 'admin') return forbidden(c, 'Viewers cannot manage workers');
  try {
    const id = c.req.param('id');
    const existing = await getWorker(c.env.DB, id);
    if (!existing) return c.json({ error: 'Worker not found' }, 404);
    const raw = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
    const body = parseWorkerBody(raw);
    if (!body) return badRequest(c, 'name and a valid ISO country are required');
    const active = raw.active === undefined ? existing.active === 1 : raw.active === true || raw.active === 1;
    // §2.2: a rename is not a pool-only edit. Entries denormalize the name, so
    // propagate it to every month and every saved version first (that helper
    // reads the stored name, so it must run before the row is overwritten).
    const renamed = body.name === existing.name ? null : await renameWorkerEverywhere(c.env.DB, id, body.name);
    await updateWorker(c.env.DB, id, { ...body, active });
    return c.json({
      worker: { ...existing, ...body, active: active ? 1 : 0 },
      renamed,
    });
  } catch (e) {
    return serverError(c, e);
  }
});

workerRoutes.delete('/:id', async (c) => {
  if (c.get('user')?.role !== 'admin') return forbidden(c, 'Viewers cannot manage workers');
  try {
    await deleteWorker(c.env.DB, c.req.param('id'));
    return c.json({ ok: true });
  } catch (e) {
    return serverError(c, e);
  }
});
