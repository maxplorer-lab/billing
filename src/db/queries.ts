/**
 * Every D1 query for the billing app, one function per operation (workspace
 * convention). Routes never inline SQL so the schema surface stays greppable.
 */
import type {
  AdditionalCostRow,
  BillingType,
  ClientRow,
  DispatchLineRow,
  EntryBfRow,
  EntryVersionRow,
  Env,
  ExtraSupportRow,
  KtLineRow,
  MonthlyEntryRow,
  OtLineRow,
  ProjectRow,
  ProjectWorkerRow,
  ProjectWorkerView,
  UserRow,
  WorkerRow,
} from '../types';
import { newId, nowIso } from '../lib/ids';
import { renameInSnapshot, type RenameCounts } from '../lib/rename';
import type { EntryPayload } from '../lib/validate';

// ── Users ───────────────────────────────────────────────────────────────

export async function hasAnyUser(db: Env['DB']): Promise<boolean> {
  const row = await db.prepare('SELECT COUNT(*) AS n FROM users').first<{ n: number }>();
  return (row?.n ?? 0) > 0;
}

export async function getUserByName(db: Env['DB'], username: string): Promise<UserRow | null> {
  return db
    .prepare('SELECT * FROM users WHERE username = ? COLLATE NOCASE')
    .bind(username)
    .first<UserRow>();
}

export async function insertUser(
  db: Env['DB'],
  username: string,
  passwordHash: string,
  role: 'admin' | 'viewer',
): Promise<UserRow> {
  const row: UserRow = {
    id: newId(),
    username,
    password_hash: passwordHash,
    role,
    created_at: nowIso(),
  };
  await db
    .prepare('INSERT INTO users (id, username, password_hash, role, created_at) VALUES (?, ?, ?, ?, ?)')
    .bind(row.id, row.username, row.password_hash, row.role, row.created_at)
    .run();
  return row;
}

export async function listUsers(db: Env['DB']): Promise<UserRow[]> {
  const { results } = await db
    .prepare('SELECT id, username, role, created_at FROM users ORDER BY created_at')
    .all<UserRow>();
  return results ?? [];
}

export async function updateUserRole(db: Env['DB'], id: string, role: 'admin' | 'viewer'): Promise<void> {
  await db.prepare('UPDATE users SET role = ? WHERE id = ?').bind(role, id).run();
}

export async function updateUserPassword(db: Env['DB'], id: string, passwordHash: string): Promise<void> {
  await db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').bind(passwordHash, id).run();
}

export async function deleteUser(db: Env['DB'], id: string): Promise<void> {
  await db.prepare('DELETE FROM users WHERE id = ?').bind(id).run();
}

// ── Clients ─────────────────────────────────────────────────────────────

export async function listClients(db: Env['DB']): Promise<ClientRow[]> {
  const { results } = await db.prepare('SELECT * FROM clients ORDER BY name COLLATE NOCASE').all<ClientRow>();
  return results ?? [];
}

export async function getClient(db: Env['DB'], id: string): Promise<ClientRow | null> {
  return db.prepare('SELECT * FROM clients WHERE id = ?').bind(id).first<ClientRow>();
}

export async function insertClient(db: Env['DB'], name: string): Promise<ClientRow> {
  const row: ClientRow = { id: newId(), name, created_at: nowIso() };
  await db.prepare('INSERT INTO clients (id, name, created_at) VALUES (?, ?, ?)').bind(row.id, row.name, row.created_at).run();
  return row;
}

export async function updateClient(db: Env['DB'], id: string, name: string): Promise<void> {
  await db.prepare('UPDATE clients SET name = ? WHERE id = ?').bind(name, id).run();
}

/** Hard delete is only allowed while the client has no projects. */
export async function countProjectsForClient(db: Env['DB'], clientId: string): Promise<number> {
  const row = await db.prepare('SELECT COUNT(*) AS n FROM projects WHERE client_id = ?').bind(clientId).first<{ n: number }>();
  return row?.n ?? 0;
}

export async function deleteClient(db: Env['DB'], id: string): Promise<void> {
  await db.prepare('DELETE FROM clients WHERE id = ?').bind(id).run();
}

// ── Projects ────────────────────────────────────────────────────────────

export async function listProjectsForClient(db: Env['DB'], clientId: string): Promise<ProjectRow[]> {
  const { results } = await db
    .prepare('SELECT * FROM projects WHERE client_id = ? ORDER BY name COLLATE NOCASE')
    .bind(clientId)
    .all<ProjectRow>();
  return results ?? [];
}

export async function getProject(db: Env['DB'], id: string): Promise<ProjectRow | null> {
  return db.prepare('SELECT * FROM projects WHERE id = ?').bind(id).first<ProjectRow>();
}

export interface ProjectInput {
  client_id: string;
  name: string;
  address: string;
  city: string;
  country_code: string;
  billing_type: BillingType;
  currency: 'EUR' | 'USD' | 'GBP';
  rate_minor: number;
}

export async function insertProject(db: Env['DB'], p: ProjectInput): Promise<ProjectRow> {
  const row: ProjectRow = {
    id: newId(),
    client_id: p.client_id,
    name: p.name,
    address: p.address,
    city: p.city,
    country_code: p.country_code,
    billing_type: p.billing_type,
    currency: p.currency,
    rate_minor: p.rate_minor,
    archived: 0,
    created_at: nowIso(),
  };
  await db
    .prepare(
      `INSERT INTO projects (id, client_id, name, address, city, country_code, billing_type, currency, rate_minor, archived, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .bind(row.id, row.client_id, row.name, row.address, row.city, row.country_code, row.billing_type, row.currency, row.rate_minor, row.archived, row.created_at)
    .run();
  return row;
}

// ── Workers pool ────────────────────────────────────────────────────────

export async function listWorkers(db: Env['DB'], opts?: { activeOnly?: boolean }): Promise<WorkerRow[]> {
  const sql = 'SELECT * FROM workers' + (opts?.activeOnly ? ' WHERE active = 1' : '') + ' ORDER BY name COLLATE NOCASE';
  const { results } = await db.prepare(sql).all<WorkerRow>();
  return results ?? [];
}

export async function getWorker(db: Env['DB'], id: string): Promise<WorkerRow | null> {
  return db.prepare('SELECT * FROM workers WHERE id = ?').bind(id).first<WorkerRow>();
}

export async function insertWorker(
  db: Env['DB'],
  w: { name: string; city: string; countryCode: string; source: 'direct' | 'recruiter'; sourceNote: string },
): Promise<WorkerRow> {
  const row: WorkerRow = {
    id: newId(),
    name: w.name,
    city: w.city,
    country_code: w.countryCode,
    source: w.source,
    source_note: w.sourceNote,
    active: 1,
    created_at: nowIso(),
  };
  await db
    .prepare('INSERT INTO workers (id, name, city, country_code, source, source_note, active, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
    .bind(row.id, row.name, row.city, row.country_code, row.source, row.source_note, row.active, row.created_at)
    .run();
  return row;
}

export async function updateWorker(
  db: Env['DB'],
  id: string,
  w: { name: string; city: string; countryCode: string; source: 'direct' | 'recruiter'; sourceNote: string; active: boolean },
): Promise<void> {
  await db
    .prepare('UPDATE workers SET name = ?, city = ?, country_code = ?, source = ?, source_note = ?, active = ? WHERE id = ?')
    .bind(w.name, w.city, w.countryCode, w.source, w.sourceNote, w.active ? 1 : 0, id)
    .run();
}

export async function deleteWorker(db: Env['DB'], id: string): Promise<void> {
  await db.prepare('DELETE FROM workers WHERE id = ?').bind(id).run();
}

/**
 * Rename a pool worker EVERYWHERE (§2.2).
 *
 * `workers.name` is the single source, but every saved month has copied it:
 * `monthly_entries.ft_name`, `entry_bfs.name`, `extra_support_lines.worker_name`,
 * `ot_lines.worker_name` — and every version keeps a full JSON snapshot holding
 * all four. Renaming only the pool row would leave past months, exports and
 * archives showing the old name, so this rewrites all of it, across every
 * client and every month (archived included).
 *
 * Matching is by name, not by id — the denormalized copies are plain strings and
 * carry no worker reference — so it only ever touches EXACT matches; a name that
 * merely contains the old one (Ana vs Anabel) is left alone. `project_workers`
 * assignments reference the worker by id and therefore follow automatically.
 */
export async function renameWorkerEverywhere(db: Env['DB'], id: string, newName: string): Promise<RenameCounts> {
  const worker = await getWorker(db, id);
  if (!worker) throw new Error('Worker not found');
  const from = worker.name;
  const to = newName.trim();
  const empty: RenameCounts = { entries: 0, bfs: 0, dispatch: 0, support: 0, kt: 0, ot: 0, versions: 0 };
  if (to === '' || from === to) return empty;

  // Count first: the counts are what the dashboard reports back, and this is the
  // only way to know them without trusting per-statement meta from the batch.
  const counted = await db
    .prepare(
      `SELECT (SELECT COUNT(*) FROM monthly_entries WHERE ft_name = ?) AS entries,
              (SELECT COUNT(*) FROM entry_bfs WHERE name = ?) AS bfs,
              (SELECT COUNT(*) FROM dispatch_lines WHERE worker_name = ?) AS dispatch,
              (SELECT COUNT(*) FROM extra_support_lines WHERE worker_name = ?) AS support,
              (SELECT COUNT(*) FROM kt_lines WHERE worker_name = ?) AS kt,
              (SELECT COUNT(*) FROM ot_lines WHERE worker_name = ?) AS ot`,
    )
    .bind(from, from, from, from, from, from)
    .first<Omit<RenameCounts, 'versions'>>();
  const counts: RenameCounts = {
    entries: counted?.entries ?? 0,
    bfs: counted?.bfs ?? 0,
    dispatch: counted?.dispatch ?? 0,
    support: counted?.support ?? 0,
    kt: counted?.kt ?? 0,
    ot: counted?.ot ?? 0,
    versions: 0,
  };

  // One batch, so the pool row and its copies can never drift apart.
  await db.batch([
    db.prepare('UPDATE workers SET name = ? WHERE id = ?').bind(to, id),
    db.prepare('UPDATE monthly_entries SET ft_name = ? WHERE ft_name = ?').bind(to, from),
    db.prepare('UPDATE entry_bfs SET name = ? WHERE name = ?').bind(to, from),
    db.prepare('UPDATE dispatch_lines SET worker_name = ? WHERE worker_name = ?').bind(to, from),
    db.prepare('UPDATE extra_support_lines SET worker_name = ? WHERE worker_name = ?').bind(to, from),
    db.prepare('UPDATE kt_lines SET worker_name = ? WHERE worker_name = ?').bind(to, from),
    db.prepare('UPDATE ot_lines SET worker_name = ? WHERE worker_name = ?').bind(to, from),
  ]);

  // Version snapshots are JSON, so they need rewriting in application code — but
  // only the rows that actually contain the old name are read and re-written.
  const versions = await db
    .prepare('SELECT id, snapshot FROM entry_versions WHERE instr(snapshot, ?) > 0')
    .bind(from)
    .all<{ id: string; snapshot: string }>();
  const writes = [];
  for (const row of versions.results ?? []) {
    const renamed = renameInSnapshot(row.snapshot, from, to);
    if (renamed.changed) writes.push(db.prepare('UPDATE entry_versions SET snapshot = ? WHERE id = ?').bind(renamed.json, row.id));
  }
  if (writes.length > 0) await db.batch(writes);
  counts.versions = writes.length;

  return counts;
}

/** @throws if a main-worker assignment already exists for the site. */
export async function assignProjectWorker(db: Env['DB'], projectId: string, workerId: string, role: 'main' | 'bf'): Promise<void> {
  if (role === 'main') {
    const existing = await db.prepare("SELECT id FROM project_workers WHERE project_id = ? AND role = 'main'").bind(projectId).first<{ id: string }>();
    if (existing) throw new Error('This site already has a main worker assigned');
  }
  await db
    .prepare('INSERT OR IGNORE INTO project_workers (id, project_id, worker_id, role) VALUES (?, ?, ?, ?)')
    .bind(newId(), projectId, workerId, role)
    .run();
}

export async function unassignProjectWorker(db: Env['DB'], projectId: string, workerId: string, role: 'main' | 'bf'): Promise<void> {
  await db.prepare('DELETE FROM project_workers WHERE project_id = ? AND worker_id = ? AND role = ?').bind(projectId, workerId, role).run();
}

/** Pool workers for a site, each with its role (null when unassigned). */
export async function listProjectWorkers(db: Env['DB'], projectId: string): Promise<ProjectWorkerView[]> {
  const { results } = await db
    .prepare(
      `SELECT w.*, pw.role AS role
       FROM workers w
       LEFT JOIN project_workers pw ON pw.worker_id = w.id AND pw.project_id = ?
       WHERE w.active = 1
       ORDER BY (pw.role IS NOT NULL) DESC, w.name COLLATE NOCASE`,
    )
    .bind(projectId)
    .all<ProjectWorkerView>();
  return results ?? [];
}

/** Resolved names for a site: { main: string, bfs: string[] }. */
export async function getProjectWorkerNames(db: Env['DB'], projectId: string): Promise<{ main: string; bfs: string[] }> {
  const rows = await listProjectWorkers(db, projectId);
  const main = rows.find((r) => r.role === 'main');
  const bfs = rows.filter((r) => r.role === 'bf').map((r) => r.name);
  return { main: main?.name ?? '', bfs };
}

export async function updateProject(db: Env['DB'], id: string, p: ProjectInput): Promise<void> {
  await db
    .prepare(
      `UPDATE projects SET name = ?, address = ?, city = ?, country_code = ?, billing_type = ?, currency = ?, rate_minor = ?
       WHERE id = ?`,
    )
    .bind(p.name, p.address, p.city, p.country_code, p.billing_type, p.currency, p.rate_minor, id)
    .run();
}

/** Replace the whole per-site worker assignment in one transaction. */
export async function setProjectWorkers(db: Env['DB'], projectId: string, mainWorkerId: string | null, bfWorkerIds: string[]): Promise<void> {
  const stmts: D1PreparedStatement[] = [db.prepare('DELETE FROM project_workers WHERE project_id = ?').bind(projectId)];
  if (mainWorkerId) {
    stmts.push(
      db.prepare('INSERT INTO project_workers (id, project_id, worker_id, role) VALUES (?, ?, ?, ?)').bind(newId(), projectId, mainWorkerId, 'main'),
    );
  }
  for (const wid of bfWorkerIds) {
    stmts.push(
      db.prepare('INSERT OR IGNORE INTO project_workers (id, project_id, worker_id, role) VALUES (?, ?, ?, ?)').bind(newId(), projectId, wid, 'bf'),
    );
  }
  await db.batch(stmts);
}

export async function setProjectArchived(db: Env['DB'], id: string, archived: boolean): Promise<void> {
  await db.prepare('UPDATE projects SET archived = ? WHERE id = ?').bind(archived ? 1 : 0, id).run();
}

/**
 * The months a site already holds an entry for — newest first. These are the
 * candidates offered by "Apply backwards", so the correction can be scoped to
 * exactly the months the operator picks instead of every created month.
 */
export async function listProjectMonths(db: Env['DB'], projectId: string): Promise<string[]> {
  const { results } = await db
    .prepare('SELECT month FROM monthly_entries WHERE project_id = ? ORDER BY month DESC')
    .bind(projectId)
    .all<{ month: string }>();
  return (results ?? []).map((r) => r.month);
}

/**
 * §2.3 "Apply backwards": pushes new rate / billing type / FT name into
 * already-created monthly entries of this site — a deliberate correction tool
 * (default OFF; entries are otherwise never retroactive).
 *
 * `months` scopes the correction to an explicit month list; omitted means every
 * created month, and an empty list applies nothing. Months without an entry are
 * simply not matched.
 */
export async function applyProjectToPastMonths(
  db: Env['DB'],
  projectId: string,
  changes: { rateMinor?: number; billingType?: BillingType; ftName?: string },
  months?: string[],
): Promise<number> {
  const sets: string[] = [];
  const vals: (string | number)[] = [];
  if (changes.rateMinor !== undefined) {
    sets.push('rate_minor = ?');
    vals.push(changes.rateMinor);
  }
  if (changes.billingType !== undefined) {
    sets.push('billing_type = ?');
    vals.push(changes.billingType);
  }
  if (changes.ftName !== undefined) {
    sets.push('ft_name = ?');
    vals.push(changes.ftName);
  }
  if (sets.length === 0) return 0;
  let where = 'project_id = ?';
  vals.push(projectId);
  if (months !== undefined) {
    // An explicit empty list means "no month selected" — apply nothing, rather
    // than silently falling back to every month.
    if (months.length === 0) return 0;
    where += ` AND month IN (${months.map(() => '?').join(', ')})`;
    vals.push(...months);
  }
  const res = await db
    .prepare(`UPDATE monthly_entries SET ${sets.join(', ')} WHERE ${where}`)
    .bind(...vals)
    .run();
  return res.meta.changes ?? 0;
}

/** Hard delete is blocked once a project has monthly entries (soft archive instead). */
export async function countEntriesForProject(db: Env['DB'], projectId: string): Promise<number> {
  const row = await db.prepare('SELECT COUNT(*) AS n FROM monthly_entries WHERE project_id = ?').bind(projectId).first<{ n: number }>();
  return row?.n ?? 0;
}

export async function deleteProject(db: Env['DB'], id: string): Promise<void> {
  await db.prepare('DELETE FROM projects WHERE id = ?').bind(id).run();
}

// ── Settings (company profile, active countries) ─────────────────────

export async function getSetting(db: Env['DB'], key: string): Promise<string | null> {
  const row = await db.prepare('SELECT value FROM settings WHERE key = ?').bind(key).first<{ value: string }>();
  return row?.value ?? null;
}

export async function setSetting(db: Env['DB'], key: string, value: string): Promise<void> {
  await db
    .prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value')
    .bind(key, value)
    .run();
}

export async function getAllSettings(db: Env['DB']): Promise<Record<string, string>> {
  const { results } = await db.prepare('SELECT key, value FROM settings').all<{ key: string; value: string }>();
  const out: Record<string, string> = {};
  for (const r of results ?? []) out[r.key] = r.value;
  return out;
}

// ── Monthly entries + lines ─────────────────────────────────────────────

export async function getEntry(db: Env['DB'], projectId: string, month: string): Promise<MonthlyEntryRow | null> {
  return db
    .prepare('SELECT * FROM monthly_entries WHERE project_id = ? AND month = ?')
    .bind(projectId, month)
    .first<MonthlyEntryRow>();
}

export async function getEntryById(db: Env['DB'], id: string): Promise<MonthlyEntryRow | null> {
  return db.prepare('SELECT * FROM monthly_entries WHERE id = ?').bind(id).first<MonthlyEntryRow>();
}

export async function listEntryMonthsForProject(db: Env['DB'], projectId: string): Promise<MonthlyEntryRow[]> {
  const { results } = await db
    .prepare('SELECT * FROM monthly_entries WHERE project_id = ? ORDER BY month DESC')
    .bind(projectId)
    .all<MonthlyEntryRow>();
  return results ?? [];
}

export async function listEntryMonthsForClient(db: Env['DB'], clientId: string): Promise<MonthlyEntryRow[]> {
  const { results } = await db
    .prepare(
      `SELECT e.* FROM monthly_entries e JOIN projects p ON p.id = e.project_id
       WHERE p.client_id = ? ORDER BY e.month DESC`,
    )
    .bind(clientId)
    .all<MonthlyEntryRow>();
  return results ?? [];
}

export interface BfsWithIds {
  bfs: EntryBfRow[];
  additionalCosts: AdditionalCostRow[];
  dispatchLines: DispatchLineRow[];
  extraSupport: ExtraSupportRow[];
  ktLines: KtLineRow[];
  otLines: OtLineRow[];
}

export async function getLines(db: Env['DB'], entryId: string): Promise<BfsWithIds> {
  const [bfs, additionalCosts, dispatchLines, extraSupport, ktLines, otLines] = await Promise.all([
    db.prepare('SELECT * FROM entry_bfs WHERE entry_id = ? ORDER BY position, rowid').bind(entryId).all<EntryBfRow>(),
    db.prepare('SELECT * FROM additional_cost_lines WHERE entry_id = ? ORDER BY position, rowid').bind(entryId).all<AdditionalCostRow>(),
    db.prepare('SELECT * FROM dispatch_lines WHERE entry_id = ? ORDER BY position, rowid').bind(entryId).all<DispatchLineRow>(),
    db.prepare('SELECT * FROM extra_support_lines WHERE entry_id = ? ORDER BY position, rowid').bind(entryId).all<ExtraSupportRow>(),
    db.prepare('SELECT * FROM kt_lines WHERE entry_id = ? ORDER BY position, rowid').bind(entryId).all<KtLineRow>(),
    db.prepare('SELECT * FROM ot_lines WHERE entry_id = ? ORDER BY position, rowid').bind(entryId).all<OtLineRow>(),
  ]);
  return {
    bfs: bfs.results ?? [],
    additionalCosts: additionalCosts.results ?? [],
    dispatchLines: dispatchLines.results ?? [],
    extraSupport: extraSupport.results ?? [],
    ktLines: ktLines.results ?? [],
    otLines: otLines.results ?? [],
  };
}

/**
 * Create the entry if missing — snapshotting the project's billing type, rate
 * and FT into the new row (never retroactive afterwards) — and return the row.
 * Opening a month writes version 1: a baseline snapshot of the untouched
 * month, so the History always starts somewhere archivable. The first real
 * Save then becomes v2.
 */
export async function ensureEntry(
  db: Env['DB'],
  project: ProjectRow,
  month: string,
): Promise<MonthlyEntryRow> {
  const existing = await getEntry(db, project.id, month);
  // Repair pass for legacy entries only: an EMPTY ft_name (month saved before
  // main-worker assignment existed) heals from the site's current assignment.
  // A month saved with a real FT name is a snapshot (§2.4) and is never
  // touched by later assignment changes.
  if (existing) {
    // A dispatch site has no full-time worker by design — never heal its empty
    // ft_name from a (stale) main-worker assignment.
    if (existing.ft_name === '' && project.billing_type !== 'dispatch') {
      const names = await getProjectWorkerNames(db, project.id);
      if (names.main) {
        await db.prepare('UPDATE monthly_entries SET ft_name = ? WHERE id = ?').bind(names.main, existing.id).run();
        return { ...existing, ft_name: names.main };
      }
    }
    return existing;
  }

  // A new month snapshots the site's current main worker as FT (editable in
  // the entry afterwards; later assignment changes never touch it).
  // §7.7: opening a month creates NO version — version 1 appears on the
  // first real Save. Fresh fields default from the project (never retroactive
  // afterwards): billing type, rate and the site's current FT worker.
  const names = await getProjectWorkerNames(db, project.id);
  const now = nowIso();
  const row: MonthlyEntryRow = {
    id: newId(),
    project_id: project.id,
    month,
    work_days: 0, // filled by the route from countWorkDays(month)
    public_holidays: 0,
    missed_coverage: 0,
    ft_days_worked: 0,
    ft_leave: 0,
    // §2.3 dispatch: no full-time worker — the FT snapshot is always empty.
    ft_name: project.billing_type === 'dispatch' ? '' : names.main,
    ft_half_day_rate_minor: 0,
    show_missed_coverage: 0, // §3: hidden from exports by default
    billing_type: project.billing_type, // snapshot — never follows project edits
    rate_minor: project.rate_minor, // snapshot — never follows project edits
    extra_costs_minor: 0,
    notes: '',
    current_version: 0,
    created_at: now,
    updated_at: now,
  };
  await db.batch([
    db
      .prepare(
        `INSERT INTO monthly_entries
          (id, project_id, month, work_days, public_holidays, missed_coverage, ft_days_worked, ft_leave, ft_name,
           ft_half_day_rate_minor, show_missed_coverage, billing_type, rate_minor, extra_costs_minor, notes, current_version, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(
        row.id,
        row.project_id,
        row.month,
        row.work_days,
        row.public_holidays,
        row.missed_coverage,
        row.ft_days_worked,
        row.ft_leave,
        row.ft_name,
        row.ft_half_day_rate_minor,
        row.show_missed_coverage,
        row.billing_type,
        row.rate_minor,
        row.extra_costs_minor,
        row.notes,
        row.current_version,
        row.created_at,
        row.updated_at,
      ),
  ]);
  return row;
}

/**
 * Full save: upsert entry fields, replace all lines, write the snapshot.
 * §7.7: mode 'new' writes a NEW version (current_version 0 → 1; otherwise
 * bump); mode 'overwrite' rewrites the CURRENT version in place — the user
 * chose "Save" over "Save as New Version".
 */
export async function saveEntry(
  db: Env['DB'],
  existing: MonthlyEntryRow,
  payload: EntryPayload,
  username: string,
  mode: 'new' | 'overwrite' = 'new',
): Promise<number> {
  // §7.7: current_version 0 = never saved; the first Save becomes v1.
  const version = mode === 'overwrite' ? Math.max(existing.current_version, 1) : Math.max(existing.current_version, 0) + 1;
  const now = nowIso();

  const stmts: D1PreparedStatement[] = [];

  stmts.push(
    db
      .prepare(
        `UPDATE monthly_entries SET
          work_days = ?, public_holidays = ?, missed_coverage = ?, ft_days_worked = ?, ft_leave = ?,
          ft_name = ?, ft_half_day_rate_minor = ?, show_missed_coverage = ?, extra_costs_minor = 0, notes = ?, current_version = ?, updated_at = ?
         WHERE id = ?`,
      )
      .bind(
        payload.work_days,
        payload.public_holidays,
        payload.missed_coverage,
        payload.ft_days_worked,
        payload.ft_leave,
        payload.ft_name,
        payload.ft_half_day_rate_minor,
        payload.show_missed_coverage === true ? 1 : 0,
        payload.notes,
        version,
        now,
        existing.id,
      ),
  );

  stmts.push(db.prepare('DELETE FROM entry_bfs WHERE entry_id = ?').bind(existing.id));
  stmts.push(db.prepare('DELETE FROM additional_cost_lines WHERE entry_id = ?').bind(existing.id));
  stmts.push(db.prepare('DELETE FROM dispatch_lines WHERE entry_id = ?').bind(existing.id));
  stmts.push(db.prepare('DELETE FROM extra_support_lines WHERE entry_id = ?').bind(existing.id));
  stmts.push(db.prepare('DELETE FROM kt_lines WHERE entry_id = ?').bind(existing.id));
  stmts.push(db.prepare('DELETE FROM ot_lines WHERE entry_id = ?').bind(existing.id));

  payload.bfs.forEach((b, i) => {
    stmts.push(
      db.prepare('INSERT INTO entry_bfs (id, entry_id, name, days_worked, half_day_rate_minor, position) VALUES (?, ?, ?, ?, ?, ?)')
        .bind(newId(), existing.id, b.name, b.days_worked, b.half_day_rate_minor, i),
    );
  });
  payload.additional_costs.forEach((l, i) => {
    stmts.push(
      db.prepare('INSERT INTO additional_cost_lines (id, entry_id, label, unit_minor, qty, position) VALUES (?, ?, ?, ?, ?, ?)')
        .bind(newId(), existing.id, l.label, l.unit_minor, l.qty, i),
    );
  });
  payload.dispatch_lines.forEach((l, i) => {
    stmts.push(
      db.prepare('INSERT INTO dispatch_lines (id, entry_id, worker_name, days, notes, position) VALUES (?, ?, ?, ?, ?, ?)')
        .bind(newId(), existing.id, l.worker_name, l.days, l.notes, i),
    );
  });
  payload.extra_support.forEach((l, i) => {
    stmts.push(
      db.prepare('INSERT INTO extra_support_lines (id, entry_id, worker_name, days, rate_minor, half_day_rate_minor, multiplier, position) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
        .bind(newId(), existing.id, l.worker_name, l.days, l.rate_minor, l.half_day_rate_minor, l.multiplier, i),
    );
  });
  payload.kt_lines.forEach((l, i) => {
    stmts.push(
      db.prepare('INSERT INTO kt_lines (id, entry_id, worker_name, days, rate_minor, half_day_rate_minor, position) VALUES (?, ?, ?, ?, ?, ?, ?)')
        .bind(newId(), existing.id, l.worker_name, l.days, l.rate_minor, l.half_day_rate_minor, i),
    );
  });
  payload.ot_lines.forEach((l, i) => {
    stmts.push(
      db.prepare('INSERT INTO ot_lines (id, entry_id, worker_name, ot_type, quantity, multiplier, rate_minor, amount_minor, position) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
        .bind(newId(), existing.id, l.worker_name, l.ot_type, l.quantity, l.multiplier, l.rate_minor, l.amount_minor, i),
    );
  });

  const snapshot = JSON.stringify({ ...payload, month: existing.month, project_id: existing.project_id });
  if (mode === 'overwrite') {
    // Rewrite the current version's snapshot in place (never un-archive).
    stmts.push(db.prepare('DELETE FROM entry_versions WHERE entry_id = ? AND version = ?').bind(existing.id, version));
  }
  stmts.push(
    db.prepare('INSERT INTO entry_versions (id, entry_id, version, snapshot, archived, created_by, created_at) VALUES (?, ?, ?, ?, 0, ?, ?)')
      .bind(newId(), existing.id, version, snapshot, username, now),
  );

  await db.batch(stmts);
  return version;
}

// ── Archives views ──────────────────────────────────────────────────────

/** All entries older than the editable window (the automatic frozen archives). */
export async function listFrozenEntriesForClient(
  db: Env['DB'],
  clientId: string,
  beforeMonth: string,
): Promise<(MonthlyEntryRow & { project_name: string; currency: string })[]> {
  const { results } = await db
    .prepare(
      `SELECT e.*, p.name AS project_name, p.currency AS currency FROM monthly_entries e
       JOIN projects p ON p.id = e.project_id
       WHERE p.client_id = ? AND e.month < ?
       ORDER BY e.month DESC, p.name COLLATE NOCASE`,
    )
    .bind(clientId, beforeMonth)
    .all<MonthlyEntryRow & { project_name: string; currency: string }>();
  return results ?? [];
}

/** Versions flagged with the manual Archive button, newest first. */
export async function listArchivedVersionsForClient(
  db: Env['DB'],
  clientId: string,
): Promise<(EntryVersionRow & { month: string; project_name: string; currency: string })[]> {
  const { results } = await db
    .prepare(
      `SELECT v.*, e.month AS month, p.name AS project_name, p.currency AS currency
       FROM entry_versions v
       JOIN monthly_entries e ON e.id = v.entry_id
       JOIN projects p ON p.id = e.project_id
       WHERE p.client_id = ? AND v.archived = 1
       ORDER BY v.archived_at DESC, e.month DESC`,
    )
    .bind(clientId)
    .all<EntryVersionRow & { month: string; project_name: string; currency: string }>();
  return results ?? [];
}

// ── Versions / archives ─────────────────────────────────────────────────

export async function listVersions(db: Env['DB'], entryId: string): Promise<EntryVersionRow[]> {
  const { results } = await db
    .prepare('SELECT * FROM entry_versions WHERE entry_id = ? ORDER BY version DESC')
    .bind(entryId)
    .all<EntryVersionRow>();
  return results ?? [];
}

export async function getVersion(db: Env['DB'], entryId: string, version: number): Promise<EntryVersionRow | null> {
  return db
    .prepare('SELECT * FROM entry_versions WHERE entry_id = ? AND version = ?')
    .bind(entryId, version)
    .first<EntryVersionRow>();
}

export async function archiveVersion(db: Env['DB'], entryId: string, version: number): Promise<void> {
  await db
    .prepare('UPDATE entry_versions SET archived = 1, archived_at = ? WHERE entry_id = ? AND version = ?')
    .bind(nowIso(), entryId, version)
    .run();
}

/** All sites with data for one client+month, in summary order. */
export async function loadClientMonthRows(
  db: Env['DB'],
  clientId: string,
  month: string,
): Promise<
  {
    project: ProjectRow;
    entry: MonthlyEntryRow;
    bfs: EntryBfRow[];
    additionalCosts: AdditionalCostRow[];
    dispatchLines: DispatchLineRow[];
    extraSupport: ExtraSupportRow[];
    ktLines: KtLineRow[];
    otLines: OtLineRow[];
  }[]
> {
  const projects = await listProjectsForClient(db, clientId);
  const out: {
    project: ProjectRow;
    entry: MonthlyEntryRow;
    bfs: EntryBfRow[];
    additionalCosts: AdditionalCostRow[];
    dispatchLines: DispatchLineRow[];
    extraSupport: ExtraSupportRow[];
    ktLines: KtLineRow[];
    otLines: OtLineRow[];
  }[] = [];
  for (const project of projects) {
    let entry = await getEntry(db, project.id, month);
    if (!entry) continue;
    // Heal legacy FT snapshots here too — this is the path the on-screen
    // summary, PDF and CSV all read. Entries saved before main-worker
    // assignment existed carry an empty ft_name; without this, exports show
    // the BFs but no Main Worker.
    if (entry.ft_name === '' && project.billing_type !== 'dispatch') {
      const names = await getProjectWorkerNames(db, project.id);
      if (names.main && names.main !== entry.ft_name) {
        await db.prepare('UPDATE monthly_entries SET ft_name = ? WHERE id = ?').bind(names.main, entry.id).run();
        entry = { ...entry, ft_name: names.main };
      }
    }
    const lines = await getLines(db, entry.id);
    out.push({ project, entry, ...lines });
  }
  return out;
}
