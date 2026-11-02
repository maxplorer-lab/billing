-- KT session lines.
-- A KT session is billed EXACTLY like Extra Support — worker + days + rate,
-- with a trailing .5 day priced at the line's half-day rate — but it is a
-- separate line type with its own table and its own section on screen and in
-- every export. A month can hold both: Extra Support covers cover/shift work,
-- KT session covers knowledge-transfer days, and the two never merge.
--
-- Empty worker names do NOT block a save here (same as Extra Support); only BF
-- and dispatch lines are blocking.
CREATE TABLE kt_lines (
  id                   TEXT PRIMARY KEY,
  entry_id             TEXT NOT NULL REFERENCES monthly_entries(id),
  worker_name          TEXT NOT NULL DEFAULT '',
  days                 INTEGER NOT NULL DEFAULT 0,
  rate_minor           INTEGER NOT NULL DEFAULT 0,
  half_day_rate_minor  INTEGER NOT NULL DEFAULT 0,
  position             INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX idx_kt_lines_entry ON kt_lines(entry_id);
