/**
 * /api/summary — the client-facing summary (spec §6). One computation feeds
 * the on-screen view, the PDF print layout and the CSV so the numbers can
 * never drift between surfaces. Optional ?project_id= narrows to one site
 * (the "export a single site" option); Grand Total is then that site's total.
 */
import { Hono } from 'hono';
import type { Context } from 'hono';
import type { AppEnv } from '../middleware/auth';
import { getClient, loadClientMonthRows } from '../db/queries';
import { buildClientSummary } from '../lib/summary';
import { summaryToCsv } from '../lib/csv';
import { badRequest, notFound, serverError } from '../middleware/errors';

export const summaryRoutes = new Hono<AppEnv>();

function isMonthKey(s: string): boolean {
  return /^\d{4}-(0[1-9]|1[0-2])$/.test(s);
}

async function buildSummary(c: Context<AppEnv>) {
  const clientId = c.req.query('client_id') ?? '';
  const month = c.req.query('month') ?? '';
  const projectId = c.req.query('project_id') ?? '';
  const live = c.req.query('live') === '1';
  if (clientId === '' || !isMonthKey(month)) return { error: badRequest(c, 'client_id and month (YYYY-MM) are required') };
  const client = await getClient(c.env.DB, clientId);
  if (!client) return { error: notFound(c, 'Client') };
  const rows = await loadClientMonthRows(c.env.DB, clientId, month);
  const filtered = projectId === '' ? rows : rows.filter((r) => r.project.id === projectId);
  return { summary: buildClientSummary(client, month, filtered, { live }) };
}

summaryRoutes.get('/', async (c) => {
  try {
    const built = await buildSummary(c);
    if ('error' in built) return built.error;
    return c.json(built.summary);
  } catch (e) {
    return serverError(c, e);
  }
});

// Live preview: the UI POSTs the dashboard's current (unsaved) edit state and
// gets back the same read-only summary shape, rendered by the exact code that
// produces exports — preview and export can never disagree.
summaryRoutes.post('/preview', async (c) => {
  try {
    const raw = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
    const clientId = typeof raw.client_id === 'string' ? raw.client_id : '';
    const month = typeof raw.month === 'string' && isMonthKey(raw.month) ? raw.month : '';
    const projectId = typeof raw.project_id === 'string' ? raw.project_id : '';
    if (clientId === '' || month === '') return badRequest(c, 'client_id and month are required');
    const client = await getClient(c.env.DB, clientId);
    if (!client) return notFound(c, 'Client');
    const rows = await loadClientMonthRows(c.env.DB, clientId, month);
    const filtered = projectId === '' ? rows : rows.filter((r) => r.project.id === projectId);
    const sites = Array.isArray(raw.sites) ? (raw.sites as Record<string, unknown>[]) : [];
    for (const site of sites) {
      const pid = typeof site.project_id === 'string' ? site.project_id : '';
      const row = filtered.find((r) => r.project.id === pid);
      if (!row) continue;
      const e = row.entry;
      const n = (v: unknown, dflt: number) => (typeof v === 'number' && Number.isFinite(v) ? v : dflt);
      const s = (v: unknown, dflt: string) => (typeof v === 'string' ? v : dflt);
      e.work_days = n(site.work_days, e.work_days);
      e.public_holidays = n(site.public_holidays, e.public_holidays);
      e.missed_coverage = n(site.missed_coverage, e.missed_coverage);
      e.ft_days_worked = n(site.ft_days_worked, e.ft_days_worked);
      e.ft_leave = n(site.ft_leave, e.ft_leave);
      e.ft_name = s(site.ft_name, e.ft_name);
      e.ft_half_day_rate_minor = n(site.ft_half_day_rate_minor, e.ft_half_day_rate_minor);
      e.show_missed_coverage = site.show_missed_coverage === true ? 1 : 0;
      const costList = Array.isArray(site.additional_costs) ? (site.additional_costs as Record<string, unknown>[]) : null;
      if (costList) {
        row.additionalCosts = costList.map((l, i) => ({
          id: 'live-' + i,
          entry_id: e.id,
          label: s(l.label, ''),
          unit_minor: n(l.unit_minor, 0),
          // §2.5: a preview cost without a qty bills one unit.
          qty: n(l.qty, 1),
          position: i,
        }));
      }
      e.notes = s(site.notes, e.notes);
      const bfList = Array.isArray(site.bfs) ? (site.bfs as Record<string, unknown>[]) : null;
      if (bfList) {
        row.bfs = bfList.map((b, i) => ({
          id: `live-${i}`,
          entry_id: e.id,
          name: s(b.name, ''),
          days_worked: n(b.days_worked, 0),
          half_day_rate_minor: n(b.half_day_rate_minor, 0),
          position: i,
        }));
      }
      const dispatchList = Array.isArray(site.dispatch_lines) ? (site.dispatch_lines as Record<string, unknown>[]) : null;
      if (dispatchList) {
        row.dispatchLines = dispatchList.map((l, i) => ({
          id: `live-${i}`,
          entry_id: e.id,
          worker_name: s(l.worker_name, ''),
          days: n(l.days, 0),
          notes: s(l.notes, ''),
          position: i,
        }));
      }
      const esList = Array.isArray(site.extra_support) ? (site.extra_support as Record<string, unknown>[]) : null;
      if (esList) {
        row.extraSupport = esList.map((l, i) => ({
          id: `live-${i}`,
          entry_id: e.id,
          worker_name: s(l.worker_name, ''),
          days: n(l.days, 0),
          rate_minor: n(l.rate_minor, 0),
          half_day_rate_minor: n(l.half_day_rate_minor, 0),
          // §2.5: a preview line without a factor prices as a plain line.
          multiplier: n(l.multiplier, 1),
          position: i,
        }));
      }
      const otList = Array.isArray(site.ot_lines) ? (site.ot_lines as Record<string, unknown>[]) : null;
      const ktList = Array.isArray(site.kt_lines) ? (site.kt_lines as Record<string, unknown>[]) : null;
      if (ktList) {
        row.ktLines = ktList.map((l, i) => ({
          id: `live-${i}`,
          entry_id: e.id,
          worker_name: s(l.worker_name, ''),
          days: n(l.days, 0),
          rate_minor: n(l.rate_minor, 0),
          half_day_rate_minor: n(l.half_day_rate_minor, 0),
          position: i,
        }));
      }
      if (otList) {
        row.otLines = otList.map((l, i) => ({
          id: `live-${i}`,
          entry_id: e.id,
          worker_name: s(l.worker_name, ''),
          ot_type: s(l.ot_type, 'daily') === 'hourly' ? 'hourly' : 'daily',
          quantity: n(l.quantity, 0),
          multiplier: n(l.multiplier, 1),
          rate_minor: n(l.rate_minor, 0),
          amount_minor: n(l.amount_minor, 0),
          position: i,
        }));
      }
    }
    return c.json(buildClientSummary(client, month, filtered, { live: true }));
  } catch (e) {
    return serverError(c, e);
  }
});

summaryRoutes.get('/summary.csv', async (c) => {
  try {
    const built = await buildSummary(c);
    if ('error' in built) return built.error;
    // Site selection (untick in the UI → ?project_ids=a,b,c): filter AFTER the
    // summary is built so the Grand Total covers exactly the exported set.
    const idsParam = c.req.query('project_ids') ?? '';
    const wanted = idsParam ? new Set(idsParam.split(',').map((s) => s.trim()).filter(Boolean)) : null;
    if (wanted) {
      built.summary.sites = built.summary.sites.filter((s) => wanted.has(s.project.id));
      built.summary.grandTotal = built.summary.sites.reduce((sum, s) => sum + s.siteTotal, 0);
    }
    const csv = summaryToCsv(built.summary);
    const slug = built.summary.client.name.replace(/[^A-Za-z0-9-_]+/g, '-').replace(/^-+|-+$/g, '') || 'client';
    return new Response(csv, {
      headers: {
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': `attachment; filename="${slug}-${built.summary.month}.csv"`,
      },
    });
  } catch (e) {
    return serverError(c, e);
  }
});
