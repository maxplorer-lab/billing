/**
 * /api/projects — site CRUD plus per-site worker assignment.
 * A site draws its workers from the global pool; the pool is filtered by the
 * site's country_code so selections never cross countries.
 */
import { Hono } from 'hono';
import type { AppEnv } from '../middleware/auth';
import { badRequest, forbidden, notFound, serverError } from '../middleware/errors';
import {
  applyProjectToPastMonths,
  countEntriesForProject,
  getProject,
  getProjectWorkerNames,
  insertProject,
  listProjectMonths,
  listProjectsForClient,
  listProjectWorkers,
  setProjectWorkers,
  unassignProjectWorker,
  updateProject,
} from '../db/queries';

export const projectRoutes = new Hono<AppEnv>();

const BILLING_TYPES = ['monthly', 'daily', 'dispatch'] as const;
const CURRENCIES = ['EUR', 'USD', 'GBP'] as const;
const ROLES = ['main', 'bf'] as const;

type BillingType = (typeof BILLING_TYPES)[number];
type Currency = (typeof CURRENCIES)[number];

function parseProjectBody(raw: Record<string, unknown>) {
  const name = typeof raw.name === 'string' ? raw.name.trim() : '';
  const client_id = typeof raw.client_id === 'string' ? raw.client_id : '';
  if (!name || !client_id) return null;
  const billing_type = BILLING_TYPES.includes(raw.billing_type as BillingType) ? (raw.billing_type as BillingType) : null;
  const currency = CURRENCIES.includes(raw.currency as Currency) ? (raw.currency as Currency) : null;
  // API contract: rate_minor (integer). Accept a decimal `rate` too for convenience.
  const rateMinor =
    typeof raw.rate_minor === 'number' && Number.isFinite(raw.rate_minor)
      ? Math.round(raw.rate_minor)
      : typeof raw.rate === 'string' || typeof raw.rate === 'number'
        ? Math.round(Number(raw.rate) * 100)
        : NaN;
  if (!billing_type || !currency || !Number.isFinite(rateMinor) || rateMinor <= 0) return null;
  const country_code = typeof raw.country_code === 'string' ? raw.country_code.trim().toUpperCase() : '';
  if (!/^[A-Z]{2}$/.test(country_code)) return null;
  return {
    name,
    client_id,
    address: typeof raw.address === 'string' ? raw.address.trim() : '',
    city: typeof raw.city === 'string' ? raw.city.trim() : '',
    country_code,
    billing_type,
    currency,
    rate_minor: rateMinor,
  };
}

projectRoutes.get('/', async (c) => {
  try {
    const clientId = c.req.query('client_id') ?? '';
    if (!clientId) return badRequest(c, 'client_id is required');
    const projects = await listProjectsForClient(c.env.DB, clientId);
    const withNames = await Promise.all(
      projects.map(async (p) => ({ ...p, ...(await getProjectWorkerNames(c.env.DB, p.id)) })),
    );
    return c.json({ projects: withNames });
  } catch (e) {
    return serverError(c, e);
  }
});

projectRoutes.post('/', async (c) => {
  if (c.get('user')?.role !== 'admin') return forbidden(c, 'Viewers cannot create sites');
  try {
    const raw = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
    const body = parseProjectBody(raw);
    if (!body) return badRequest(c, 'name, client_id, country_code, billing_type, currency and a positive rate are required');
    const project = await insertProject(c.env.DB, body);
    // §2.3 dispatch: no primary worker — a dispatch site is only linked to workers.
    const mainWorkerId =
      body.billing_type === 'dispatch'
        ? null
        : typeof raw.main_worker_id === 'string' && raw.main_worker_id
          ? raw.main_worker_id
          : null;
    const bfWorkerIds = Array.isArray(raw.bf_worker_ids) ? raw.bf_worker_ids.filter((v): v is string => typeof v === 'string') : [];
    await setProjectWorkers(c.env.DB, project.id, mainWorkerId, bfWorkerIds);
    const names = await getProjectWorkerNames(c.env.DB, project.id);
    return c.json({ project, workerNames: names }, 201);
  } catch (e) {
    return serverError(c, e);
  }
});

projectRoutes.get('/:id', async (c) => {
  try {
    const project = await getProject(c.env.DB, c.req.param('id'));
    if (!project) return notFound(c, 'Site');
    const [workerNames, projectWorkers, months] = await Promise.all([
      getProjectWorkerNames(c.env.DB, project.id),
      listProjectWorkers(c.env.DB, project.id),
      listProjectMonths(c.env.DB, project.id),
    ]);
    return c.json({ project, workerNames, projectWorkers, months });
  } catch (e) {
    return serverError(c, e);
  }
});

projectRoutes.put('/:id', async (c) => {
  if (c.get('user')?.role !== 'admin') return forbidden(c, 'Viewers cannot edit sites');
  try {
    const id = c.req.param('id');
    const project = await getProject(c.env.DB, id);
    if (!project) return notFound(c, 'Site');
    const raw = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
    const body = parseProjectBody(raw);
    if (!body) return badRequest(c, 'name, client_id, country_code, billing_type, currency and a positive rate are required');
    await updateProject(c.env.DB, id, body);
    // §2.3 dispatch: no primary worker — a dispatch site is only linked to workers.
    const mainWorkerId =
      body.billing_type === 'dispatch'
        ? null
        : typeof raw.main_worker_id === 'string' && raw.main_worker_id
          ? raw.main_worker_id
          : null;
    const bfWorkerIds = Array.isArray(raw.bf_worker_ids) ? raw.bf_worker_ids.filter((v): v is string => typeof v === 'string') : [];
    await setProjectWorkers(c.env.DB, id, mainWorkerId, bfWorkerIds);

    // §2.3 "Apply backwards" (default OFF): a deliberate correction tool that
    // pushes rate / billing type / FT into already-created entries. An explicit
    // `apply_months` list scopes it to those months; omitted or empty = every
    // created month.
    let applied = 0;
    if (raw.apply_past_months === true) {
      const rateChanged = body.rate_minor !== project.rate_minor;
      const typeChanged = body.billing_type !== project.billing_type;
      const names = await getProjectWorkerNames(c.env.DB, id);
      // An explicit `apply_months` list (even empty) scopes the correction;
      // omitted entirely means every created month.
      const targetMonths = Array.isArray(raw.apply_months)
        ? raw.apply_months.filter((m): m is string => typeof m === 'string' && /^\d{4}-\d{2}$/.test(m))
        : undefined;
      applied = await applyProjectToPastMonths(
        c.env.DB,
        id,
        {
          rateMinor: rateChanged ? body.rate_minor : undefined,
          billingType: typeChanged ? body.billing_type : undefined,
          ftName: names.main || undefined,
        },
        targetMonths,
      );
    }

    const names = await getProjectWorkerNames(c.env.DB, id);
    return c.json({ project: { ...project, ...body }, workerNames: names, applied_past: applied });
  } catch (e) {
    return serverError(c, e);
  }
});

projectRoutes.post('/:id/workers', async (c) => {
  if (c.get('user')?.role !== 'admin') return forbidden(c, 'Viewers cannot assign workers');
  try {
    const raw = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
    const workerId = typeof raw.worker_id === 'string' ? raw.worker_id : '';
    const role = ROLES.includes(raw.role as (typeof ROLES)[number]) ? (raw.role as (typeof ROLES)[number]) : null;
    if (!workerId || !role) return badRequest(c, 'worker_id and role are required');
    await c.env.DB.prepare(
      `INSERT INTO project_workers (id, project_id, worker_id, role)
       SELECT ?, ?, ?, ? WHERE EXISTS (SELECT 1 FROM workers WHERE id = ? AND active = 1)
       AND NOT EXISTS (SELECT 1 FROM project_workers WHERE project_id = ? AND worker_id = ? AND role = ?)`,
    )
      .bind(crypto.randomUUID(), c.req.param('id'), workerId, role, workerId, c.req.param('id'), workerId, role)
      .run();
    return c.json({ ok: true });
  } catch (e) {
    return serverError(c, e);
  }
});

projectRoutes.delete('/:id/workers/:workerId', async (c) => {
  if (c.get('user')?.role !== 'admin') return forbidden(c, 'Viewers cannot assign workers');
  try {
    const roleParam = c.req.query('role');
    const role = ROLES.includes(roleParam as (typeof ROLES)[number]) ? (roleParam as (typeof ROLES)[number]) : null;
    if (!role) return badRequest(c, 'role query parameter is required');
    await unassignProjectWorker(c.env.DB, c.req.param('id'), c.req.param('workerId'), role);
    return c.json({ ok: true });
  } catch (e) {
    return serverError(c, e);
  }
});

projectRoutes.post('/:id/archive', async (c) => {
  if (c.get('user')?.role !== 'admin') return forbidden(c, 'Viewers cannot archive sites');
  try {
    await c.env.DB.prepare('UPDATE projects SET archived = 1 WHERE id = ?').bind(c.req.param('id')).run();
    return c.json({ ok: true });
  } catch (e) {
    return serverError(c, e);
  }
});

projectRoutes.post('/:id/unarchive', async (c) => {
  if (c.get('user')?.role !== 'admin') return forbidden(c, 'Viewers cannot archive sites');
  try {
    await c.env.DB.prepare('UPDATE projects SET archived = 0 WHERE id = ?').bind(c.req.param('id')).run();
    return c.json({ ok: true });
  } catch (e) {
    return serverError(c, e);
  }
});

projectRoutes.delete('/:id', async (c) => {
  if (c.get('user')?.role !== 'admin') return forbidden(c, 'Viewers cannot delete sites');
  try {
    const id = c.req.param('id');
    const entries = await countEntriesForProject(c.env.DB, id);
    if (entries > 0) return badRequest(c, 'This site has monthly data — archive it instead');
    await c.env.DB.prepare('DELETE FROM projects WHERE id = ?').bind(id).run();
    return c.json({ ok: true });
  } catch (e) {
    return serverError(c, e);
  }
});
