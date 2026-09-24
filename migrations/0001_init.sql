-- Billing — initial schema (0001).
-- All money is stored as INTEGER minor units (cents) in the project's
-- currency; no conversion ever happens. Months are plain 'YYYY-MM' keys.
-- Migrations are append-only: never edit an applied file.

-- ── Users & roles ────────────────────────────────────────────────
CREATE TABLE users (
  id            TEXT PRIMARY KEY,
  username      TEXT NOT NULL UNIQUE COLLATE NOCASE,
  password_hash TEXT NOT NULL,              -- pbkdf2$sha256$<iter>$<salt>$<hash>
  role          TEXT NOT NULL DEFAULT 'viewer' CHECK (role IN ('admin', 'viewer')),
  created_at    TEXT NOT NULL
);

-- ── Clients ──────────────────────────────────────────────────────
CREATE TABLE clients (
  id         TEXT PRIMARY KEY,
  name       TEXT NOT NULL,
  created_at TEXT NOT NULL
);

-- ── Projects / sites ─────────────────────────────────────────────
CREATE TABLE projects (
  id           TEXT PRIMARY KEY,
  client_id    TEXT NOT NULL REFERENCES clients(id),
  name         TEXT NOT NULL,
  address      TEXT NOT NULL DEFAULT '',
  billing_type TEXT NOT NULL DEFAULT 'monthly' CHECK (billing_type IN ('monthly', 'daily')),
  currency     TEXT NOT NULL DEFAULT 'EUR' CHECK (currency IN ('EUR', 'USD', 'GBP')),
  rate_minor   INTEGER NOT NULL DEFAULT 0,  -- monthly or daily rate depending on billing_type
  ft_worker    TEXT NOT NULL DEFAULT '',    -- current default FT (new months copy it)
  archived     INTEGER NOT NULL DEFAULT 0,  -- soft delete; hard delete blocked when months exist
  created_at   TEXT NOT NULL
);
CREATE INDEX idx_projects_client ON projects(client_id);

-- Onboarded Backfill pool — per project only, never global.
CREATE TABLE project_bfs (
  id         TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id),
  name       TEXT NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE(project_id, name)
);

-- ── Monthly entries ──────────────────────────────────────────────
-- One row per project+month. billing_type/rate_minor are snapshotted from
-- the project when the entry is FIRST created; later project edits never
-- touch existing months (never retroactive). Frozen state is derived from
-- the month key (current + previous 2 months are editable, UTC) — no cron.
CREATE TABLE monthly_entries (
  id                TEXT PRIMARY KEY,
  project_id        TEXT NOT NULL REFERENCES projects(id),
  month             TEXT NOT NULL,
  work_days         INTEGER NOT NULL DEFAULT 0,
  public_holidays   INTEGER NOT NULL DEFAULT 0,
  missed_coverage   INTEGER NOT NULL DEFAULT 0,
  ft_days_worked    INTEGER NOT NULL DEFAULT 0,
  ft_leave          INTEGER NOT NULL DEFAULT 0,
  ft_name           TEXT NOT NULL DEFAULT '',
  billing_type      TEXT NOT NULL CHECK (billing_type IN ('monthly', 'daily')),
  rate_minor        INTEGER NOT NULL,
  extra_costs_minor INTEGER NOT NULL DEFAULT 0,
  notes             TEXT NOT NULL DEFAULT '',
  current_version   INTEGER NOT NULL DEFAULT 1,
  created_at        TEXT NOT NULL,
  updated_at        TEXT NOT NULL,
  UNIQUE(project_id, month)
);
CREATE INDEX idx_entries_project_month ON monthly_entries(project_id, month);

-- Backfill lines for the month. An empty name BLOCKS save & export.
CREATE TABLE entry_bfs (
  id          TEXT PRIMARY KEY,
  entry_id    TEXT NOT NULL REFERENCES monthly_entries(id),
  name        TEXT NOT NULL DEFAULT '',
  days_worked INTEGER NOT NULL DEFAULT 0,
  position    INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX idx_entry_bfs_entry ON entry_bfs(entry_id);

-- Extra support lines: worker + days + rate (rate defaults to the internal
-- daily equivalent at line-creation time but is always user-editable).
CREATE TABLE extra_support_lines (
  id          TEXT PRIMARY KEY,
  entry_id    TEXT NOT NULL REFERENCES monthly_entries(id),
  worker_name TEXT NOT NULL DEFAULT '',
  days        INTEGER NOT NULL DEFAULT 0,
  rate_minor  INTEGER NOT NULL DEFAULT 0,
  position    INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX idx_extra_support_entry ON extra_support_lines(entry_id);

-- Overtime lines: user-typed amount (defaulted per OT rules in the UI,
-- e.g. hourly quantity > 4 h counts as one full day) — amount is what bills.
CREATE TABLE ot_lines (
  id          TEXT PRIMARY KEY,
  entry_id    TEXT NOT NULL REFERENCES monthly_entries(id),
  worker_name TEXT NOT NULL DEFAULT '',
  ot_type     TEXT NOT NULL DEFAULT 'daily' CHECK (ot_type IN ('daily', 'hourly')),
  quantity    REAL NOT NULL DEFAULT 0,     -- days (daily) or hours (hourly)
  multiplier  REAL NOT NULL DEFAULT 1,
  amount_minor INTEGER NOT NULL DEFAULT 0,
  position    INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX idx_ot_entry ON ot_lines(entry_id);

-- ── Version history ──────────────────────────────────────────────
-- Every Save appends one immutable snapshot row (full JSON). Archive flags
-- a version; multiple archived versions of the same month coexist.
CREATE TABLE entry_versions (
  id         TEXT PRIMARY KEY,
  entry_id   TEXT NOT NULL REFERENCES monthly_entries(id),
  version    INTEGER NOT NULL,
  snapshot   TEXT NOT NULL,
  archived   INTEGER NOT NULL DEFAULT 0,
  archived_at TEXT,
  created_by TEXT,
  created_at TEXT NOT NULL,
  UNIQUE(entry_id, version)
);
CREATE INDEX idx_versions_entry ON entry_versions(entry_id);
