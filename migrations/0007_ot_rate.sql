-- §2.4 OT: an explicit per-unit OT rate — per day when the line is Daily, per
-- hour when it is Hourly. 0 = "use the default", mirroring the half-day-rate
-- convention: the site's daily equivalent (Daily) or an eighth of it (Hourly).
-- The stored amount_minor stays the source of truth for billing; the rate only
-- feeds the dashboard's auto-amount until the user types an amount.
ALTER TABLE ot_lines ADD COLUMN rate_minor INTEGER NOT NULL DEFAULT 0;
