-- What an independent review of the approval found.

-- The subject of a fact goes to Claude with the fact. Whoever proposes writes it, and 80 characters had room for an order.
-- The same rule as isKey() in src/text.ts.
ALTER TABLE brain.fact
  DROP CONSTRAINT fact_key_check,
  ADD CONSTRAINT key_is_a_short_name CHECK (key ~ '^[a-z0-9]+(_[a-z0-9]+){0,4}$' AND length(key) <= 40);

-- Two changes in what 0005 created. The time limit follows the clock, because now() stops when a transaction begins, and one
-- that stays open would have more time. And a correction ends the undoing, which would throw it away.
CREATE OR REPLACE FUNCTION brain.check_change() RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  CASE OLD.status || ' to ' || NEW.status
    -- The owner decides.
    WHEN 'proposed to approved', 'proposed to rejected' THEN
      INSERT INTO brain.decision (fact_id, key, kind, title, body)
      VALUES (OLD.id, OLD.key, OLD.kind, OLD.title, OLD.body);
    -- The owner undoes it, and the proposal comes back as it was.
    WHEN 'approved to proposed', 'rejected to proposed' THEN
      DELETE FROM brain.decision WHERE fact_id = OLD.id AND decided_at > clock_timestamp() - interval '1 day'
      RETURNING key, kind, title, body INTO NEW.key, NEW.kind, NEW.title, NEW.body;
      IF NOT FOUND THEN
        RAISE insufficient_privilege USING MESSAGE = 'This decision can no longer be undone';
      END IF;
      NEW.approved_at := NULL;
      DELETE FROM brain.passage WHERE fact_id = OLD.id;
    -- The owner corrects a fact. What was proposed is not needed anymore.
    WHEN 'approved to approved' THEN
      DELETE FROM brain.decision WHERE fact_id = OLD.id;
    -- The owner stops using a fact or uses it again.
    WHEN 'approved to superseded', 'superseded to approved' THEN NULL;
    ELSE RAISE insufficient_privilege USING MESSAGE = 'A fact cannot go from ' || OLD.status || ' to ' || NEW.status;
  END CASE;
  RETURN NEW;
END;
$$;

-- The clock again, for a proposal that expires while a transaction is open.
ALTER POLICY review_decide ON brain.fact USING (
  sensitivity <> 'restricted' AND (status IN ('approved', 'superseded') OR expires_at > clock_timestamp())
);
