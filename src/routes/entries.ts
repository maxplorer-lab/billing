/**
 * /api/entries — the monthly-entry surface: fetch (with computed defaults and
 * frozen flag), save (versioned snapshot, validation, conflict detection),
 * version history and per-version Archive.
 *
 * Rules enforced here (spec §2.4/§2.5/§5):
 *  - saving into a frozen month (older than current − 2, UTC) is rejected;
 *  - an empty BF name blocks the save (ValidationError from normalizeEntryPayload);
 *  - a save based on a stale version returns 409 with the current version, so
 *    the UI can offer reload-or-overwrite;
 *  - every successful save bumps current_version and appends an entry_versions
 *    snapshot; Archive flags a version without touching any other row.
 */
import { Hono } from 'hono';
import type { AppEnv } from '../middleware/auth';
import {
  archiveVersion,
  ensureEntry,
  getEntryById,
  getLines,
  getProject,
  getProjectWorkerNames,
  getVersion,
  listProjectWorkers,
  listVersions,
  saveEntry,
} from '../db/queries';
import { countWorkDays } from '../lib/workdays';
import { isFrozenMonth } from '../lib/window';
import { dailyEquivalent } from '../lib/calc';
import { ValidationError, normalizeEntryPayload } from '../lib/validate';
import type { EntryWithLines } from '../types';
import type { EntryResponse, VersionDetail, VersionMeta } from '../lib/api';
import { badRequest, conflict, forbidden, notFound, serverError } from '../middleware/errors';

export const entryRoutes = new Hono<AppEnv>();

function isMonthKey(s: string): boolean {
  return /^\d{4}-(0[1-9]|1[0-2])$/.test(s);
}

entryRoutes.get('/', async (c) => {
  try {
    const projectId = c.req.query('project_id') ?? '';
    const month = c.req.query('month') ?? '';
    if (projectId === '' || !isMonthKey(month)) return badRequest(c, 'project_id and month (YYYY-MM) are required');
    const project = await getProject(c.env.DB, projectId);
    if (!project) return notFound(c, 'Site');
    const entry = await ensureEntry(c.env.DB, project, month);
    const lines = await getLines(c.env.DB, entry.id);
    const workerNames = await getProjectWorkerNames(c.env.DB, projectId);
    const projectWorkers = await listProjectWorkers(c.env.DB, projectId);
    const withLines: EntryWithLines = { entry, ...lines };
    const res: EntryResponse = {
      entry: withLines.entry,
      bfs: withLines.bfs,
      additionalCosts: withLines.additionalCosts,
      dispatchLines: withLines.dispatchLines,
      extraSupport: withLines.extraSupport,
      ktLines: withLines.ktLines,
      otLines: withLines.otLines,
      project,
      workerNames,
      projectWorkers,
      frozen: isFrozenMonth(month),
      dailyEquivalentMinor: dailyEquivalent(entry.billing_type, entry.rate_minor, entry.work_days || countWorkDays(month)),
    };
    return c.json(res);
  } catch (e) {
    return serverError(c, e);
  }
});

entryRoutes.put('/', async (c) => {
  if (c.get('user')?.role !== 'admin') return forbidden(c, 'Viewers cannot edit entries');
  try {
    const body = await c.req.json<{
      project_id?: string;
      month?: string;
      base_version?: number;
      overwrite_conflict?: boolean;
      version_mode?: 'new' | 'overwrite';
      payload?: unknown;
    }>();
    const projectId = body.project_id ?? '';
    const month = body.month ?? '';
    if (projectId === '' || !isMonthKey(month)) return badRequest(c, 'project_id and month (YYYY-MM) are required');

    if (isFrozenMonth(month)) {
      return forbidden(c, 'This month is a frozen archive and can no longer be edited');
    }

    const project = await getProject(c.env.DB, projectId);
    if (!project) return notFound(c, 'Site');
    if (project.archived) return badRequest(c, 'This site is archived and accepts no new months');

    const entry = await ensureEntry(c.env.DB, project, month);
    if (!body.overwrite_conflict && typeof body.base_version === 'number' && body.base_version !== entry.current_version) {
      return conflict(c, 'Someone saved a newer version of this month while you were editing', {
        conflict: true,
        currentVersion: entry.current_version,
      });
    }

    const payload = normalizeEntryPayload(body.payload);
    const mode = body.version_mode === 'overwrite' ? 'overwrite' : 'new';
    const version = await saveEntry(c.env.DB, entry, payload, c.get('user').username, mode);
    return c.json({ ok: true, version, entryId: entry.id });
  } catch (e) {
    if (e instanceof ValidationError) return badRequest(c, e.message);
    return serverError(c, e);
  }
});

entryRoutes.get('/:id/versions', async (c) => {
  try {
    const entryId = c.req.param('id');
    const rows = await listVersions(c.env.DB, entryId);
    const metas: VersionMeta[] = rows.map((r) => ({
      id: r.id,
      version: r.version,
      archived: !!r.archived,
      archivedAt: r.archived_at,
      createdBy: r.created_by,
      createdAt: r.created_at,
    }));
    return c.json({ versions: metas });
  } catch (e) {
    return serverError(c, e);
  }
});

entryRoutes.get('/:id/versions/:v', async (c) => {
  try {
    const row = await getVersion(c.env.DB, c.req.param('id'), Number(c.req.param('v')));
    if (!row) return notFound(c, 'Version');
    const detail: VersionDetail = {
      id: row.id,
      version: row.version,
      archived: !!row.archived,
      archivedAt: row.archived_at,
      createdBy: row.created_by,
      createdAt: row.created_at,
      snapshot: JSON.parse(row.snapshot),
    };
    return c.json(detail);
  } catch (e) {
    return serverError(c, e);
  }
});

entryRoutes.post('/:id/versions/:v/archive', async (c) => {
  if (c.get('user')?.role !== 'admin') return forbidden(c);
  try {
    const entryId = c.req.param('id');
    const version = Number(c.req.param('v'));
    const entry = await getEntryById(c.env.DB, entryId);
    if (!entry) return notFound(c, 'Entry');
    if (!(await getVersion(c.env.DB, entryId, version))) return notFound(c, 'Version');
    await archiveVersion(c.env.DB, entryId, version);
    return c.json({ ok: true });
  } catch (e) {
    return serverError(c, e);
  }
});
