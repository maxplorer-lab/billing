-- Company profile + active-countries settings (key/value, admin-managed).
CREATE TABLE IF NOT EXISTS settings (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

-- Sites gain a city: it labels the export site block ("Milan total").
ALTER TABLE projects ADD COLUMN city TEXT NOT NULL DEFAULT '';
