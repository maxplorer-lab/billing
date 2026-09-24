/**
 * /api/archives — the read-only archive surface (spec §5.4): entries older
 * than the editable window (frozen automatically) and versions flagged with
 * the manual Archive button. Individual snapshots are fetched through
 * /api/entries/:id/versions/:v.
 */
import { Hono } from 'hono';
import type { AppEnv } from '../middleware/auth';
import { listArchivedVersionsForClient, listFrozenEntriesForClient } from '../db/queries';
import { editableWindowStart } from '../lib/window';
import { badRequest, serverError } from '../middleware/errors';

export const archiveRoutes = new Hono<AppEnv>();

archiveRoutes.get('/', async (c) => {
  try {
    const clientId = c.req.query('client_id') ?? '';
    if (clientId === '') return badRequest(c, 'client_id is required');
    const windowStart = editableWindowStart();
    const [frozen, archivedVersions] = await Promise.all([
      listFrozenEntriesForClient(c.env.DB, clientId, windowStart),
      listArchivedVersionsForClient(c.env.DB, clientId),
    ]);
    return c.json({
      windowStart,
      frozen: frozen.map((e) => ({
        entry_id: e.id,
        project_id: e.project_id,
        project_name: e.project_name,
        currency: e.currency,
        month: e.month,
        current_version: e.current_version,
        updated_at: e.updated_at,
      })),
      archivedVersions: archivedVersions.map((v) => ({
        version: v.version,
        entry_id: v.entry_id,
        project_name: v.project_name,
        currency: v.currency,
        month: v.month,
        created_by: v.created_by,
        created_at: v.created_at,
        archived_at: v.archived_at,
      })),
    });
  } catch (e) {
    return serverError(c, e);
  }
});
