-- What an independent review of the approval found.

-- The subject of a fact goes to Claude with the fact. Whoever proposes writes it, and 80 characters had room for an order.
-- The same rule as isKey() in src/text.ts.
ALTER TABLE brain.fact
  DROP CONSTRAINT fact_key_check,
  ADD CONSTRAINT key_is_a_short_name CHECK (key ~ '^[a-z0-9]+(_[a-z0-9]+){0,4}$' AND length(key) <= 40);
