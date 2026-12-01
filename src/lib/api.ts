/**
 * Shapes crossing the /api boundary. The web app imports these from
 * ../../src/lib/api so the client and server can never drift.
 */
import type {
  AdditionalCostRow,
  ClientRow,
  DispatchLineRow,
  EntryBfRow,
  EntryVersionRow,
  ExtraSupportRow,
  KtLineRow,
  MonthlyEntryRow,
  OtLineRow,
  ProjectRow,
  ProjectWorkerView,
  WorkerRow,
} from '../types';
import type { EntryPayload } from './validate';
import type { ClientSummary } from './summary';

export interface Me {
  id: string;
  username: string;
  role: 'admin' | 'viewer';
}

/** Site list row: project fields plus resolved worker names. */
export type ProjectListItem = ProjectRow & { main: string; bfs: string[] };

/**
 * GET /api/projects/:id — the site, its assigned workers, and the months it
 * already holds an entry for (newest first) so the editor can offer a scoped
 * "apply backwards".
 */
export interface ProjectDetail {
  project: ProjectRow;
  workerNames: { main: string; bfs: string[] };
  projectWorkers: ProjectWorkerView[];
  months: string[];
}

export interface EntryResponse {
  entry: MonthlyEntryRow;
  bfs: EntryBfRow[];
  additionalCosts: AdditionalCostRow[];
  dispatchLines: DispatchLineRow[];
  extraSupport: ExtraSupportRow[];
  ktLines: KtLineRow[];
  otLines: OtLineRow[];
  project: ProjectRow;
  workerNames: { main: string; bfs: string[] };
  projectWorkers: ProjectWorkerView[];
  frozen: boolean;
  dailyEquivalentMinor: number; // internal helper for the form's defaults
}

export interface SaveResponse {
  ok: true;
  version: number;
  entryId: string;
}

export interface VersionMeta {
  id: string;
  version: number;
  archived: boolean;
  archivedAt: string | null;
  createdBy: string | null;
  createdAt: string;
}

export interface VersionDetail extends VersionMeta {
  /** `extra_costs_minor` survives only on snapshots saved before 0010. */
  snapshot: EntryPayload & { month: string; project_id: string; extra_costs_minor?: number };
}

export interface ApiError {
  error: string;
}

export type SaveConflict = { conflict: true; currentVersion: number };

// Re-exports so the web app has one import site for everything API-shaped.
export type {
  AdditionalCostRow,
  ClientRow,
  ProjectRow,
  ProjectWorkerView,
  WorkerRow,
  MonthlyEntryRow,
  EntryBfRow,
  DispatchLineRow,
  ExtraSupportRow,
  KtLineRow,
  OtLineRow,
  EntryVersionRow,
  EntryPayload,
  ClientSummary,
};
