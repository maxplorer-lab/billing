-- §3 Missed-coverage export toggle: when MC > 0 the line is hidden from
-- exports by default; the user can opt in per month (billing math unchanged).
ALTER TABLE monthly_entries ADD COLUMN show_missed_coverage INTEGER NOT NULL DEFAULT 0;
