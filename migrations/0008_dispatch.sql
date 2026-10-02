-- Dispatch / on-request billing (spec §2.3, §3).
-- A third billing type for sites worked only when the client asks: a month may
-- hold 30 days, or none over three months. There is NO full-time worker — the
-- site is just linked to workers, and each entry line records a worker name,
-- a number of days and a free-text note (e.g. a ticket number). Everything
-- else (versioning, the freeze window, OT / Extra Support / Extra Costs /
-- Notes, PDF/CSV exports) behaves exactly as it does today.
--
-- ── Why this migration looks unusual ──────────────────────────────────────
-- `billing_type` carries a CHECK ('monthly','daily') on TWO tables and SQLite
-- cannot alter a CHECK in place, so both must be rebuilt. D1 does NOT honour
-- `PRAGMA foreign_keys = OFF` inside a migration (it runs the whole file in one
-- transaction), and `PRAGMA defer_foreign_keys = ON` does NOT stop
-- ON DELETE CASCADE from firing. So, per Cloudflare's guidance + the
-- Detach → Rebuild → Reattach pattern:
--   1. detach `project_workers` (projects' only CASCADE child) by rebuilding it
--      with the projects FK temporarily demoted to NO ACTION;
--   2. rebuild `projects` and `monthly_entries` with the widened CHECK;
--   3. reattach `project_workers` with ON DELETE CASCADE restored;
--   4. `PRAGMA defer_foreign_keys = OFF` immediately before the implicit
--      COMMIT — SQLite's deferred-FK counter is left non-zero by DROP+RENAME,
--      so it must be switched off at the very end (the row counts are
--      otherwise preserved verbatim; verified with `PRAGMA foreign_key_check`).
PRAGMA defer_foreign_keys = ON;

-- ── 1. DETACH project_workers (projects FK → NO ACTION) ───────────────────
CREATE TABLE project_workers_detached (
  id          TEXT PRIMARY KEY,
  project_id  TEXT NOT NULL REFERENCES projects(id),
  worker_id   TEXT NOT NULL REFERENCES workers(id) ON DELETE CASCADE,
  role        TEXT NOT NULL CHECK (role IN ('main', 'bf')),
  UNIQUE (project_id, worker_id, role)
);
INSERT INTO project_workers_detached SELECT id, project_id, worker_id, role FROM project_workers;
DROP TABLE project_workers;
ALTER TABLE project_workers_detached RENAME TO project_workers;
CREATE INDEX idx_project_workers_project ON project_workers (project_id);
CREATE INDEX idx_project_workers_worker  ON project_workers (worker_id);

-- ── 2. Rebuild projects + monthly_entries with the widened CHECK ──────────
CREATE TABLE projects_new (
  id           TEXT PRIMARY KEY,
  client_id    TEXT NOT NULL REFERENCES clients(id),
  name         TEXT NOT NULL,
  address      TEXT NOT NULL DEFAULT '',
  billing_type TEXT NOT NULL DEFAULT 'monthly' CHECK (billing_type IN ('monthly', 'daily', 'dispatch')),
  currency     TEXT NOT NULL DEFAULT 'EUR' CHECK (currency IN ('EUR', 'USD', 'GBP')),
  rate_minor   INTEGER NOT NULL DEFAULT 0,  -- monthly, daily or dispatch-per-day rate
  ft_worker    TEXT NOT NULL DEFAULT '',
  archived     INTEGER NOT NULL DEFAULT 0,
  created_at   TEXT NOT NULL,
  country_code TEXT NOT NULL DEFAULT 'GR',
  city         TEXT NOT NULL DEFAULT ''
);
INSERT INTO projects_new
  (id, client_id, name, address, billing_type, currency, rate_minor, ft_worker, archived, created_at, country_code, city)
  SELECT id, client_id, name, address, billing_type, currency, rate_minor, ft_worker, archived, created_at, country_code, city
  FROM projects;
DROP TABLE projects;
ALTER TABLE projects_new RENAME TO projects;
CREATE INDEX idx_projects_client ON projects(client_id);

CREATE TABLE monthly_entries_new (
  id                TEXT PRIMARY KEY,
  project_id        TEXT NOT NULL REFERENCES projects(id),
  month             TEXT NOT NULL,
  work_days         INTEGER NOT NULL DEFAULT 0,
  public_holidays   INTEGER NOT NULL DEFAULT 0,
  missed_coverage   INTEGER NOT NULL DEFAULT 0,
  ft_days_worked    INTEGER NOT NULL DEFAULT 0,
  ft_leave          INTEGER NOT NULL DEFAULT 0,
  ft_name           TEXT NOT NULL DEFAULT '',
  ft_half_day_rate_minor INTEGER NOT NULL DEFAULT 0,
  show_missed_coverage   INTEGER NOT NULL DEFAULT 0,
  billing_type      TEXT NOT NULL CHECK (billing_type IN ('monthly', 'daily', 'dispatch')),
  rate_minor        INTEGER NOT NULL,
  extra_costs_minor INTEGER NOT NULL DEFAULT 0,
  notes             TEXT NOT NULL DEFAULT '',
  current_version   INTEGER NOT NULL DEFAULT 1,
  created_at        TEXT NOT NULL,
  updated_at        TEXT NOT NULL,
  UNIQUE(project_id, month)
);
INSERT INTO monthly_entries_new
  (id, project_id, month, work_days, public_holidays, missed_coverage, ft_days_worked, ft_leave, ft_name,
   ft_half_day_rate_minor, show_missed_coverage, billing_type, rate_minor, extra_costs_minor, notes,
   current_version, created_at, updated_at)
  SELECT id, project_id, month, work_days, public_holidays, missed_coverage, ft_days_worked, ft_leave, ft_name,
         ft_half_day_rate_minor, show_missed_coverage, billing_type, rate_minor, extra_costs_minor, notes,
         current_version, created_at, updated_at
  FROM monthly_entries;
DROP TABLE monthly_entries;
ALTER TABLE monthly_entries_new RENAME TO monthly_entries;
CREATE INDEX idx_entries_project_month ON monthly_entries(project_id, month);

-- ── 3. REATTACH project_workers (projects FK → ON DELETE CASCADE) ─────────
CREATE TABLE project_workers_reattached (
  id          TEXT PRIMARY KEY,
  project_id  TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  worker_id   TEXT NOT NULL REFERENCES workers(id) ON DELETE CASCADE,
  role        TEXT NOT NULL CHECK (role IN ('main', 'bf')),
  UNIQUE (project_id, worker_id, role)
);
INSERT INTO project_workers_reattached SELECT id, project_id, worker_id, role FROM project_workers;
DROP TABLE project_workers;
ALTER TABLE project_workers_reattached RENAME TO project_workers;
CREATE INDEX idx_project_workers_project ON project_workers (project_id);
CREATE INDEX idx_project_workers_worker  ON project_workers (worker_id);

-- ── Dispatch lines ─────────────────────────────────────────────────────────
-- One row per worker dispatched in a dispatch site+month: worker + days + a
-- per-line note (ticket number, etc.). An empty worker name blocks save and
-- export, exactly like an empty BF name.
CREATE TABLE dispatch_lines (
  id          TEXT PRIMARY KEY,
  entry_id    TEXT NOT NULL REFERENCES monthly_entries(id),
  worker_name TEXT NOT NULL DEFAULT '',
  days        INTEGER NOT NULL DEFAULT 0,
  notes       TEXT NOT NULL DEFAULT '',
  position    INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX idx_dispatch_entry ON dispatch_lines(entry_id);

-- Turn deferring back off immediately before the implicit COMMIT. This both
-- validates now and clears SQLite's deferred-FK counter, which the DROP+RENAME
-- sequence above leaves non-zero (foreign_key_check is clean; see header).
PRAGMA foreign_key_check;
PRAGMA defer_foreign_keys = OFF;
