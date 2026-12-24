-- Undoing a decision, and one place that says what may happen to a fact.

ALTER TABLE brain.fact
  -- The fact that took its place. Empty when the owner just stopped using it. Not a foreign key, because pg_dump cannot
  -- put the rows of one table in an order that respects it.
  ADD COLUMN replaced_by uuid,
  ADD CONSTRAINT only_superseded_is_replaced CHECK (replaced_by IS NULL OR status = 'superseded'),
  -- Whoever proposes chooses this date. An infinite one would break the page that shows it.
  ADD CONSTRAINT proposal_expires_in_a_month
    CHECK (isfinite(expires_at) AND expires_at - created_at <= interval '31 days');
ALTER TABLE brain.source ADD CONSTRAINT source_has_real_date CHECK (isfinite(dated));

-- What was proposed, word for word, while the decision can still be undone. It is apart from the fact because the owner
-- may have taken something out of the text on purpose: the MCP role must not see it, and it is deleted after a day.
CREATE TABLE brain.decision (
  fact_id uuid PRIMARY KEY REFERENCES brain.fact ON DELETE CASCADE,
  decided_at timestamptz NOT NULL DEFAULT now(),
  key text,
  kind text,
  title text NOT NULL,
  body text NOT NULL
);

-- The only changes that exist. Everything else is refused, so what was approved can never be rejected, and after a day it
-- can never be a proposal again. Together with the policy "review_clear", that means it can never be deleted.
CREATE FUNCTION brain.check_change() RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  CASE OLD.status || ' to ' || NEW.status
    -- The owner decides.
    WHEN 'proposed to approved', 'proposed to rejected' THEN
      INSERT INTO brain.decision (fact_id, key, kind, title, body)
      VALUES (OLD.id, OLD.key, OLD.kind, OLD.title, OLD.body);
    -- The owner undoes it, and the proposal comes back as it was.
    WHEN 'approved to proposed', 'rejected to proposed' THEN
      DELETE FROM brain.decision WHERE fact_id = OLD.id AND decided_at > now() - interval '1 day'
      RETURNING key, kind, title, body INTO NEW.key, NEW.kind, NEW.title, NEW.body;
      IF NOT FOUND THEN
        RAISE insufficient_privilege USING MESSAGE = 'This decision can no longer be undone';
      END IF;
      NEW.approved_at := NULL;
      DELETE FROM brain.passage WHERE fact_id = OLD.id;
    -- The owner corrects a fact, stops using it or uses it again.
    WHEN 'approved to approved', 'approved to superseded', 'superseded to approved' THEN NULL;
    ELSE RAISE insufficient_privilege USING MESSAGE = 'A fact cannot go from ' || OLD.status || ' to ' || NEW.status;
  END CASE;
  RETURN NEW;
END;
$$;
REVOKE EXECUTE ON FUNCTION brain.check_change FROM PUBLIC;
-- For the same roles as the policies. The owner of the database can still repair anything.
CREATE TRIGGER check_change BEFORE UPDATE ON brain.fact
  FOR EACH ROW WHEN (row_security_active('brain.fact')) EXECUTE FUNCTION brain.check_change();

-- Which rows, before and after the change: nothing that expired can be decided or come back.
DROP POLICY review_decide ON brain.fact;
CREATE POLICY review_decide ON brain.fact FOR UPDATE TO brain_review USING (
  sensitivity <> 'restricted' AND (status IN ('approved', 'superseded') OR expires_at > now())
);
GRANT UPDATE (replaced_by) ON brain.fact TO brain_review;

ALTER TABLE brain.decision ENABLE ROW LEVEL SECURITY;
GRANT SELECT ON brain.decision TO brain_backup;
GRANT SELECT, DELETE, INSERT (fact_id, key, kind, title, body) ON brain.decision TO brain_review;
CREATE POLICY review_read ON brain.decision FOR SELECT TO brain_review USING (
  fact_id IN (SELECT id FROM brain.fact)
);
CREATE POLICY review_undo ON brain.decision FOR DELETE TO brain_review USING (
  fact_id IN (SELECT id FROM brain.fact)
);
-- Only a true copy of a proposal that still waits. Otherwise the role could give an old fact a decision made just now.
CREATE POLICY review_decide ON brain.decision FOR INSERT TO brain_review WITH CHECK (
  EXISTS (
    SELECT FROM brain.fact
    WHERE id = fact_id AND status = 'proposed'
      AND (fact.key, fact.kind, fact.title, fact.body)
          IS NOT DISTINCT FROM (decision.key, decision.kind, decision.title, decision.body)
  )
);
