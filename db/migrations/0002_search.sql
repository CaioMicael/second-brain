-- Everything the hybrid search reads.

CREATE EXTENSION IF NOT EXISTS vector WITH SCHEMA public;
CREATE EXTENSION IF NOT EXISTS unaccent WITH SCHEMA public;

-- Portuguese stemming that ignores accents. Stop words are dropped first: they are listed with accents
-- ("não"), so after unaccent they would no longer be recognized.
CREATE TEXT SEARCH DICTIONARY brain.portuguese_stop (
  TEMPLATE = pg_catalog.simple, STOPWORDS = portuguese, ACCEPT = false
);
CREATE TEXT SEARCH CONFIGURATION brain.portuguese (COPY = pg_catalog.portuguese);
ALTER TEXT SEARCH CONFIGURATION brain.portuguese
  ALTER MAPPING FOR hword, hword_part, word
  WITH brain.portuguese_stop, public.unaccent, pg_catalog.portuguese_stem;

-- Facts, documents and projects in one shape. security_invoker makes the view obey the caller's
-- permissions; without it, the view would read everything as its owner. A fact whose source the caller cannot see
-- is still listed, without the source.
CREATE VIEW brain.memory WITH (security_invoker = true) AS
  SELECT fact.id, 'fact' AS type, fact.key, fact.kind, fact.title, fact.body, fact.basis, fact.sensitivity,
         coalesce(source.dated, brain.local_date(coalesce(fact.approved_at, fact.created_at))) AS date,
         source.title AS source, fact.valid_from, fact.valid_to
  FROM brain.fact LEFT JOIN brain.source ON source.id = fact.source_id
  UNION ALL
  SELECT id, 'document', key, kind, title, body, NULL, sensitivity,
         brain.local_date(coalesce(approved_at, created_at)), NULL, NULL, NULL
  FROM brain.document
  UNION ALL
  SELECT id, 'project', key, state, title,
         concat_ws(E'\n', 'Objetivo: ' || goal, 'Próximo passo: ' || next_step, 'Último avanço: ' || last_progress),
         NULL, sensitivity, updated_on, NULL, NULL, NULL
  FROM brain.project;

-- The searchable pieces: one per fact or project, one per section of a document. They exist only after
-- approval, so a proposal has nothing to be found by.
--
-- No search index on purpose. Reading every row is exact, and 5,000 of them take about 0.2 s. A full-text index
-- would not be used under row level security anyway, because "@@" is not marked as leakproof.
CREATE TABLE brain.passage (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  fact_id uuid REFERENCES brain.fact ON DELETE CASCADE,
  document_id uuid REFERENCES brain.document ON DELETE CASCADE,
  project_id uuid REFERENCES brain.project ON DELETE CASCADE,
  memory_id uuid NOT NULL GENERATED ALWAYS AS (coalesce(fact_id, document_id, project_id)) STORED,
  position int NOT NULL,
  title text NOT NULL,
  body text NOT NULL,
  search tsvector NOT NULL GENERATED ALWAYS AS (
    setweight(to_tsvector('brain.portuguese', title), 'A') ||
    setweight(to_tsvector('brain.portuguese', body), 'B')
  ) STORED,
  -- Empty until the text is sent to the embedding model. Meanwhile the passage is found by its words.
  embedding vector(1024),
  embedding_model text,
  UNIQUE (memory_id, position),
  CHECK (num_nonnulls(fact_id, document_id, project_id) = 1),
  CHECK ((embedding IS NULL) = (embedding_model IS NULL))
);

-- Rebuilds the passages when an approved text changes, so an old embedding never outlives its text.
-- Runs with the permissions of whoever changed the text (it is not SECURITY DEFINER).
CREATE FUNCTION brain.refresh_passages() RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  DELETE FROM brain.passage WHERE memory_id = NEW.id;
  INSERT INTO brain.passage (fact_id, document_id, project_id, position, title, body)
  SELECT CASE type WHEN 'fact' THEN id END,
         CASE type WHEN 'document' THEN id END,
         CASE type WHEN 'project' THEN id END,
         section.position, title, section.body
  FROM brain.memory,
       -- Before each Markdown heading.
       regexp_split_to_table(memory.body, '\n+(?=#{1,3} )') WITH ORDINALITY AS section (body, position)
  WHERE id = NEW.id;
  RETURN NULL;
END;
$$;
CREATE TRIGGER refresh_passages AFTER INSERT OR UPDATE OF title, body, status ON brain.fact
  FOR EACH ROW WHEN (NEW.status = 'approved') EXECUTE FUNCTION brain.refresh_passages();
CREATE TRIGGER refresh_passages AFTER INSERT OR UPDATE OF title, body, status ON brain.document
  FOR EACH ROW WHEN (NEW.status = 'approved') EXECUTE FUNCTION brain.refresh_passages();
CREATE TRIGGER refresh_passages AFTER INSERT OR UPDATE OF title, goal, next_step, last_progress ON brain.project
  FOR EACH ROW EXECUTE FUNCTION brain.refresh_passages();
