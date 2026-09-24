-- Global workers pool (replaces free-text ft_worker / project BF lists).
-- country_code = 2-letter ISO-3166-1 alpha-2, uppercase.
CREATE TABLE IF NOT EXISTS workers (
  id           TEXT PRIMARY KEY,
  name         TEXT NOT NULL,
  country_code TEXT NOT NULL,
  active       INTEGER NOT NULL DEFAULT 1,
  created_at   TEXT NOT NULL
);

-- Per-site assignment: exactly one main worker + 0..N backfills per site.
CREATE TABLE IF NOT EXISTS project_workers (
  id          TEXT PRIMARY KEY,
  project_id  TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  worker_id   TEXT NOT NULL REFERENCES workers(id) ON DELETE CASCADE,
  role        TEXT NOT NULL CHECK (role IN ('main', 'bf')),
  UNIQUE (project_id, worker_id, role)
);
CREATE INDEX IF NOT EXISTS idx_project_workers_project ON project_workers (project_id);
CREATE INDEX IF NOT EXISTS idx_project_workers_worker  ON project_workers (worker_id);

-- Sites live in a country; the pool pickers filter on it.
ALTER TABLE projects ADD COLUMN country_code TEXT NOT NULL DEFAULT 'GR';

-- Keep old ft_worker column (existing rows may still hold text; the app now
-- resolves the main worker from project_workers). Drop the old BF table.
DROP TABLE IF EXISTS project_bfs;
DROP TABLE IF EXISTS project_bfs;
