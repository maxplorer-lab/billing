/**
 * Typed /api client. Every failure surfaces as an ApiError carrying the
 * server's JSON message; a 409 save conflict carries the server's current
 * version so the UI can offer reload-or-overwrite.
 */
import type {
  ClientRow,
  EntryResponse,
  Me,
  ProjectDetail,
  ProjectListItem,
  ProjectRow,
  WorkerRow,
  SaveResponse,
  VersionDetail,
  VersionMeta,
} from '../../src/lib/api';
import type { EntryPayload } from '../../src/lib/validate';
import type { RenameCounts } from '../../src/lib/rename';
import type { ClientSummary } from '../../src/lib/summary';

export class ApiError extends Error {
  status: number;
  conflict: boolean;
  currentVersion?: number;
  constructor(status: number, message: string, conflict = false, currentVersion?: number) {
    super(message);
    this.status = status;
    this.conflict = conflict;
    this.currentVersion = currentVersion;
  }
}

async function call<T>(method: string, url: string, body?: unknown): Promise<T> {
  const res = await fetch(url, {
    method,
    headers: body !== undefined ? { 'Content-Type': 'application/json' } : undefined,
    body: body !== undefined ? JSON.stringify(body) : undefined,
    credentials: 'same-origin',
  });
  if (res.status === 204) return undefined as T;
  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) {
    const msg = typeof data.error === 'string' ? data.error : `Request failed (${res.status})`;
    throw new ApiError(res.status, msg, data.conflict === true, data.currentVersion as number | undefined);
  }
  return data as T;
}

// ── Auth ────────────────────────────────────────────────────────────────

export const api = {
  setupStatus: () => call<{ needsSetup: boolean }>('GET', '/api/auth/setup-status'),
  setup: (username: string, password: string) =>
    call<Me>('POST', '/api/auth/setup', { username, password }),
  login: (username: string, password: string) => call<Me>('POST', '/api/auth/login', { username, password }),
  logout: () => call<{ ok: true }>('POST', '/api/auth/logout'),
  me: () => call<Me>('GET', '/api/me'),

  // ── Users ──
  users: () => call<{ users: (Me & { created_at: string })[] }>('GET', '/api/users'),
  createUser: (username: string, password: string, role: 'admin' | 'viewer') =>
    call<Me>('POST', '/api/users', { username, password, role }),
  updateUser: (id: string, patch: { role?: 'admin' | 'viewer'; password?: string }) =>
    call<{ ok: true }>('PATCH', `/api/users/${id}`, patch),
  deleteUser: (id: string) => call<{ ok: true }>('DELETE', `/api/users/${id}`),

  // ── Clients ──
  clients: () => call<{ clients: ClientRow[] }>('GET', '/api/clients'),
  createClient: (name: string) => call<{ client: ClientRow }>('POST', '/api/clients', { name }),
  updateClient: (id: string, name: string) => call<{ ok: true }>('PATCH', `/api/clients/${id}`, { name }),
  deleteClient: (id: string) => call<{ ok: true }>('DELETE', `/api/clients/${id}`),

  // ── Workers pool ──
  workers: () => call<{ workers: WorkerRow[] }>('GET', '/api/workers'),
  createWorker: (name: string, city: string, country_code: string, source: 'direct' | 'recruiter' = 'direct', source_note = '') =>
    call<{ worker: WorkerRow }>('POST', '/api/workers', { name, city, country_code, source, source_note }),
  updateWorker: (
    id: string,
    patch: { name?: string; city?: string; country_code?: string; source?: 'direct' | 'recruiter'; source_note?: string; active?: number },
  ) => call<{ worker: WorkerRow; renamed: RenameCounts | null }>('PUT', `/api/workers/${id}`, patch),

  // ── Projects ──
  projects: (clientId: string) => call<{ projects: ProjectListItem[] }>('GET', `/api/projects?client_id=${encodeURIComponent(clientId)}`),
  project: (id: string) => call<ProjectDetail>('GET', `/api/projects/${id}`),
  createProject: (body: Record<string, unknown>) => call<{ project: ProjectRow }>('POST', '/api/projects', body),
  updateProject: (id: string, body: Record<string, unknown>) =>
    call<{ ok: true; applied_past?: number }>('PUT', `/api/projects/${id}`, body),
  archiveProject: (id: string) => call<{ ok: true }>('POST', `/api/projects/${id}/archive`),
  unarchiveProject: (id: string) => call<{ ok: true }>('POST', `/api/projects/${id}/unarchive`),
  deleteProject: (id: string) => call<{ ok: true }>('DELETE', `/api/projects/${id}`),

  // ── Entries ──
  entry: (projectId: string, month: string) =>
    call<EntryResponse>('GET', `/api/entries?project_id=${encodeURIComponent(projectId)}&month=${month}`),
  saveEntry: (
    projectId: string,
    month: string,
    baseVersion: number | null,
    payload: EntryPayload,
    overwriteConflict: boolean,
    /** §7.7: 'new' = Save as New Version (default); 'overwrite' = Save. */
    versionMode: 'new' | 'overwrite' = 'new',
  ) =>
    call<SaveResponse>('PUT', '/api/entries', {
      project_id: projectId,
      month,
      base_version: baseVersion,
      overwrite_conflict: overwriteConflict,
      version_mode: versionMode,
      payload,
    }),
  versions: (entryId: string) => call<{ versions: VersionMeta[] }>('GET', `/api/entries/${entryId}/versions`),
  version: (entryId: string, v: number) => call<VersionDetail>('GET', `/api/entries/${entryId}/versions/${v}`),
  archiveVersion: (entryId: string, v: number) => call<{ ok: true }>('POST', `/api/entries/${entryId}/versions/${v}/archive`),

  // ── Settings ──
  settings: () => call<{ company_name: string; active_countries: string[] }>('GET', '/api/settings'),
  updateSettings: (patch: { company_name?: string; active_countries?: string[] }) =>
    call<{ company_name: string; active_countries: string[] }>('PUT', '/api/settings', patch),

  // ── Summary / exports ──
  summary: (clientId: string, month: string, projectId?: string) =>
    call<ClientSummary>(
      'GET',
      `/api/summary?client_id=${encodeURIComponent(clientId)}&month=${month}${projectId ? `&project_id=${encodeURIComponent(projectId)}` : ''}`,
    ),
  summaryCsvUrl: (clientId: string, month: string, projectId?: string, projectIds?: string[]) => {
    const q = new URLSearchParams({ client_id: clientId, month });
    if (projectId) q.set('project_id', projectId);
    // Site selection: when the user unticks sites, the CSV follows the same set.
    if (projectIds && projectIds.length > 0) q.set('project_ids', projectIds.join(','));
    return `/api/summary/summary.csv?${q.toString()}`;
  },
  /** Live preview: POST the dashboard's unsaved edit state for an exact export-shape render. */
  summaryPreview: (body: {
    client_id: string;
    month: string;
    project_id?: string;
    sites: Record<string, unknown>[];
  }) => call<ClientSummary>('POST', '/api/summary/preview', body),
};
