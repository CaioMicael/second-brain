-- Who can do what. Three layers protect the facts from the MCP server: it has no UPDATE or DELETE
-- anywhere, it can only name some columns when it inserts, and row level security filters every row.
-- The review page has the same kind of limits: it decides about facts and cannot create one.
-- test/db/access.test.ts tries to get around them, and test/db/mutations.ts removes them one by one to check that
-- the tests notice.

-- Neither role can log in until the owner gives it a password with `npm run db:password`.
DO $$
BEGIN
  -- The MCP tools in the Worker.
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'brain_mcp') THEN CREATE ROLE brain_mcp NOLOGIN; END IF;
  -- The review page, which is another Worker. Never give this one to the MCP tools.
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'brain_review') THEN CREATE ROLE brain_review NOLOGIN; END IF;
  -- By default anyone can connect and create temporary tables.
  EXECUTE format('REVOKE ALL ON DATABASE %I FROM PUBLIC', current_database());
  EXECUTE format('GRANT CONNECT ON DATABASE %I TO brain_mcp, brain_review', current_database());
END;
$$;
ALTER ROLE brain_mcp SET statement_timeout = '10s';
ALTER ROLE brain_review SET statement_timeout = '10s';

GRANT USAGE ON SCHEMA brain TO brain_mcp, brain_review;
-- Postgres lets everyone run a new function.
REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA brain FROM PUBLIC;
GRANT EXECUTE ON FUNCTION brain.local_date TO brain_mcp, brain_review;

ALTER TABLE brain.source ENABLE ROW LEVEL SECURITY;
ALTER TABLE brain.fact ENABLE ROW LEVEL SECURITY;
ALTER TABLE brain.evidence ENABLE ROW LEVEL SECURITY;
ALTER TABLE brain.document ENABLE ROW LEVEL SECURITY;
ALTER TABLE brain.project ENABLE ROW LEVEL SECURITY;
ALTER TABLE brain.usage ENABLE ROW LEVEL SECURITY;
ALTER TABLE brain.passage ENABLE ROW LEVEL SECURITY;

-- MCP: reads what is approved, current and not restricted. The other tables follow from these three.
GRANT SELECT ON brain.fact, brain.document, brain.project, brain.source, brain.evidence, brain.passage, brain.memory
  TO brain_mcp;
CREATE POLICY mcp_read ON brain.fact FOR SELECT TO brain_mcp USING (
  status = 'approved' AND sensitivity <> 'restricted' AND daterange(valid_from, valid_to) @> brain.local_date()
);
CREATE POLICY mcp_read ON brain.document FOR SELECT TO brain_mcp USING (
  status = 'approved' AND sensitivity <> 'restricted'
);
CREATE POLICY mcp_read ON brain.project FOR SELECT TO brain_mcp USING (sensitivity <> 'restricted');
CREATE POLICY mcp_read ON brain.evidence FOR SELECT TO brain_mcp USING (
  fact_id IN (SELECT id FROM brain.fact)
);
CREATE POLICY mcp_read ON brain.source FOR SELECT TO brain_mcp USING (
  sensitivity <> 'restricted'
  AND (id IN (SELECT source_id FROM brain.fact) OR id IN (SELECT source_id FROM brain.evidence))
);
CREATE POLICY mcp_read ON brain.passage FOR SELECT TO brain_mcp USING (
  memory_id IN (SELECT id FROM brain.memory)
);

-- MCP: proposes. The status, the sensitivity and the approval date are not in the list of columns, and the
-- policy would refuse other values even if a later migration added them by mistake.
GRANT INSERT (id, kind, title, excerpt, dated) ON brain.source TO brain_mcp;
CREATE POLICY mcp_propose ON brain.source FOR INSERT TO brain_mcp WITH CHECK (
  kind = 'conversation' AND sensitivity = 'personal'
);
GRANT INSERT (id, key, kind, title, body, basis, source_id, expires_at) ON brain.fact TO brain_mcp;
CREATE POLICY mcp_propose ON brain.fact FOR INSERT TO brain_mcp WITH CHECK (
  status = 'proposed' AND approved_at IS NULL AND sensitivity = 'personal' AND basis IN ('stated', 'inferred')
);

-- MCP: records searches, but cannot read them back.
GRANT INSERT (client, queries, returned) ON brain.usage TO brain_mcp;
CREATE POLICY mcp_record ON brain.usage FOR INSERT TO brain_mcp WITH CHECK (true);

-- Review page: sees the facts in any status, with their sources. Not the restricted ones, so their text cannot
-- reach the embedding model or a browser through it.
GRANT SELECT ON brain.fact, brain.source, brain.evidence, brain.passage, brain.memory TO brain_review;
CREATE POLICY review_read ON brain.fact FOR SELECT TO brain_review USING (sensitivity <> 'restricted');
CREATE POLICY review_read ON brain.source FOR SELECT TO brain_review USING (sensitivity <> 'restricted');
CREATE POLICY review_read ON brain.evidence FOR SELECT TO brain_review USING (
  fact_id IN (SELECT id FROM brain.fact)
);
-- The trigger that builds the passages runs with its permissions and reads brain.memory, which also names these two.
-- They have no policy for this role, so it finds them empty.
GRANT SELECT ON brain.document, brain.project TO brain_review;

-- Review page: decides. A proposal can only become something else, and only until it expires. What was rejected
-- stays rejected.
GRANT UPDATE (key, kind, title, body, status, approved_at, superseded_at) ON brain.fact TO brain_review;
CREATE POLICY review_decide ON brain.fact FOR UPDATE TO brain_review
  USING (sensitivity <> 'restricted'
         AND (status IN ('approved', 'superseded') OR (status = 'proposed' AND expires_at > now())))
  WITH CHECK (status <> 'proposed');

-- Review page: writes the passages, through the trigger, and their embeddings.
GRANT INSERT (fact_id, document_id, project_id, position, title, body), UPDATE (embedding, embedding_model), DELETE
  ON brain.passage TO brain_review;
CREATE POLICY review_all ON brain.passage TO brain_review USING (fact_id IN (SELECT id FROM brain.fact));

-- Review page: clears what expired, and the conversations that nothing uses anymore. A foreign key protects the others.
GRANT DELETE ON brain.fact, brain.source TO brain_review;
CREATE POLICY review_clear ON brain.fact FOR DELETE TO brain_review USING (
  status IN ('proposed', 'rejected') AND expires_at <= now()
);
CREATE POLICY review_clear ON brain.source FOR DELETE TO brain_review USING (kind = 'conversation');
