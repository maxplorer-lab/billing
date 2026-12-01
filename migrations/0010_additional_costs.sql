-- Additional Costs lines (renamed from the single "Extra Costs" amount).
--
-- A month can now carry any number of described costs — transport, materials,
-- a permit — each with its own short description and a face-value amount.
-- They are billed at face value on top of the day work: never per day, never
-- part of the FT/BF reconciliation.
--
-- Existing data is preserved: every month that carried `extra_costs_minor > 0`
-- gets one untitled line holding exactly that amount, and the legacy column is
-- zeroed so a total can never be counted twice. The column itself stays
-- (NOT NULL DEFAULT 0) because old version snapshots still hold it; this is a
-- purely additive migration, so no table has to be rebuilt.
CREATE TABLE additional_cost_lines (
  id           TEXT PRIMARY KEY,
  entry_id     TEXT NOT NULL REFERENCES monthly_entries(id),
  label        TEXT NOT NULL DEFAULT '',
  amount_minor INTEGER NOT NULL DEFAULT 0,
  position     INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX idx_additional_costs_entry ON additional_cost_lines(entry_id);

INSERT INTO additional_cost_lines (id, entry_id, label, amount_minor, position)
  SELECT lower(hex(randomblob(16))), id, '', extra_costs_minor, 0
  FROM monthly_entries WHERE extra_costs_minor > 0;

UPDATE monthly_entries SET extra_costs_minor = 0 WHERE extra_costs_minor > 0;
