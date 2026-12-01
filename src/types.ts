/**
 * Type surface shared by every module: Env bindings and the shape of each D1
 * row, mirroring migrations/0001_init.sql. API payload types live in lib/api.ts.
 */

export type Env = {
  DB: D1Database;
  ASSETS: Fetcher;
  PRESENCE_DO: DurableObjectNamespace;
  JWT_SECRET: string;
  APP_NAME?: string;
};

export type Role = 'admin' | 'viewer';
/** Dispatch = on-request work, paid per day; a month may hold 30 days or none. */
export type BillingType = 'monthly' | 'daily' | 'dispatch';
export type Currency = 'EUR' | 'USD' | 'GBP';
export type OtType = 'daily' | 'hourly';

export interface UserRow {
  id: string;
  username: string;
  password_hash: string;
  role: Role;
  created_at: string;
}

export interface ClientRow {
  id: string;
  name: string;
  created_at: string;
}

export interface ProjectRow {
  id: string;
  client_id: string;
  name: string;
  address: string;
  city: string;
  country_code: string;
  billing_type: BillingType;
  currency: Currency;
  rate_minor: number;
  archived: number;
  created_at: string;
}

/** One row of the global workers pool. `source` is internal-only (recruiter tracking) and never exported. */
export interface WorkerRow {
  id: string;
  name: string; // full name
  city: string;
  country_code: string;
  source: 'direct' | 'recruiter';
  source_note: string;
  active: number;
  created_at: string;
}

/** Per-site assignment of a pool worker (role: main | bf). */
export interface ProjectWorkerRow {
  id: string;
  project_id: string;
  worker_id: string;
  role: 'main' | 'bf';
}

/** Pool worker joined with its per-site role, or null when unassigned. */
export interface ProjectWorkerView extends WorkerRow {
  role: 'main' | 'bf' | null;
}

export interface MonthlyEntryRow {
  id: string;
  project_id: string;
  month: string; // 'YYYY-MM'
  work_days: number;
  public_holidays: number;
  missed_coverage: number;
  ft_days_worked: number;
  ft_leave: number;
  ft_name: string;
  /** §3: 0 = half of the daily equivalent; > 0 overrides for the FT's half-day portion. */
  ft_half_day_rate_minor: number;
  /** §3: when Missed Coverage > 0, false hides the line from exports (default). */
  show_missed_coverage: number;
  billing_type: BillingType;
  rate_minor: number;
  /** Legacy single amount — always 0 since 0010 turned costs into lines. */
  extra_costs_minor: number;
  notes: string;
  current_version: number;
  created_at: string;
  updated_at: string;
}

export interface EntryBfRow {
  /** §3 half-day support: 0 = half of the applicable full rate; > 0 overrides. */
  half_day_rate_minor: number;
  id: string;
  entry_id: string;
  name: string;
  days_worked: number;
  position: number;
}

/**
 * One dispatch line on a Dispatch entry: a worker + a day count + a free-text
 * note (e.g. a ticket number). Dispatch replaces the FT/BF sections — there is
 * no main worker on a dispatch site.
 */
export interface DispatchLineRow {
  id: string;
  entry_id: string;
  worker_name: string;
  days: number;
  notes: string;
  position: number;
}

export interface ExtraSupportRow {
  /** §3 half-day support: 0 = half of the line rate; > 0 overrides. */
  half_day_rate_minor: number;
  id: string;
  entry_id: string;
  worker_name: string;
  days: number;
  rate_minor: number;
  /** §2.5 quantity factor: the line bills days × rate × multiplier (default 1). */
  multiplier: number;
  position: number;
}

/**
 * One KT session line. Billed exactly like Extra Support (worker + days + rate,
 * trailing .5 day at the half-day rate) but stored and shown separately, so a
 * month can carry Extra Support and KT session lines side by side.
 */
export interface KtLineRow {
  /** §3 half-day support: 0 = half of the line rate; > 0 overrides. */
  half_day_rate_minor: number;
  id: string;
  entry_id: string;
  worker_name: string;
  days: number;
  rate_minor: number;
  position: number;
 }

/**
 * One Additional Costs line: a description, a unit price and a quantity. A
 * month may carry several (transport, materials, a permit…). Unlike the
 * support lines this is not per-day work — it never touches the FT/BF day pool.
 */
export interface AdditionalCostRow {
  id: string;
  entry_id: string;
  label: string;
  /** §2.5 unit price — €40 per day, per van, per permit…; the line bills unit × qty. */
  unit_minor: number;
  /** §2.5 how many units (4 days, 2 vans); blank/0 means 1 — never billed as nothing. */
  qty: number;
  position: number;
}

export interface OtLineRow {
  id: string;
  entry_id: string;
  worker_name: string;
  ot_type: OtType;
  quantity: number;
  multiplier: number;
  /** §2.4 per-unit OT rate (per day when Daily, per hour when Hourly); 0 = use the site default (daily equivalent, or its 1/8 share per hour). */
  rate_minor: number;
  amount_minor: number;
  position: number;
}

export interface EntryVersionRow {
  id: string;
  entry_id: string;
  version: number;
  snapshot: string;
  archived: number;
  archived_at: string | null;
  created_by: string | null;
  created_at: string;
}

/** A monthly entry with its line rows — the unit the API moves around. */
export interface EntryWithLines {
  entry: MonthlyEntryRow;
  bfs: EntryBfRow[];
  extraSupport: ExtraSupportRow[];
  ktLines: KtLineRow[];
  additionalCosts: AdditionalCostRow[];
  otLines: OtLineRow[];
  dispatchLines: DispatchLineRow[];
}
