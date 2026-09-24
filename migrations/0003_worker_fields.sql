-- Workers gain a city and an internal-only source flag. country_code already
-- exists (2-letter, ISO 3166-1 alpha-2 — now selectable from a full ISO list).
ALTER TABLE workers ADD COLUMN city TEXT NOT NULL DEFAULT '';
ALTER TABLE workers ADD COLUMN source TEXT NOT NULL DEFAULT 'direct';
ALTER TABLE workers ADD COLUMN source_note TEXT NOT NULL DEFAULT '';
