-- Additional Costs: a cost line is a UNIT PRICE × a QTY.
--
-- The line always meant "€40 per day for 4 days" or "€40 per van for 2 vans",
-- but the columns said `amount_minor` + `multiplier`, which read as "an amount
-- repeated N times" and got confused with the OT *multiplier* (a rate factor).
-- Renaming them to what they hold keeps the code, the form and the exports
-- saying the same thing. The arithmetic is unchanged: unit × qty = amount
-- (a blank/0 qty still bills one unit), and existing values carry over as is.
ALTER TABLE additional_cost_lines RENAME COLUMN amount_minor TO unit_minor;
ALTER TABLE additional_cost_lines RENAME COLUMN multiplier TO qty;
