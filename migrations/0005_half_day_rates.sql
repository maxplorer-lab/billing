-- §3 Half-day support: the trailing .5 of any Days field bills at a per-line
-- Half Day Rate. 0 = default (half of that line's applicable full rate);
-- > 0 overrides the default. Stored per snapshot line so saved versions and
-- archives keep the exact rate that existed when they were saved.

ALTER TABLE monthly_entries ADD COLUMN ft_half_day_rate_minor INTEGER NOT NULL DEFAULT 0;
ALTER TABLE entry_bfs ADD COLUMN half_day_rate_minor INTEGER NOT NULL DEFAULT 0;
ALTER TABLE extra_support_lines ADD COLUMN half_day_rate_minor INTEGER NOT NULL DEFAULT 0;
