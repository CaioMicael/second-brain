-- What the memory is made of. Rules that must always hold are constraints here, not code in the Worker.

CREATE EXTENSION IF NOT EXISTS btree_gist WITH SCHEMA public;

-- The day where the owner lives. The server runs in UTC, where a Brazilian evening is already tomorrow. This is the
-- only place that knows the time zone: use it instead of current_date.
CREATE FUNCTION brain.local_date(moment timestamptz DEFAULT now()) RETURNS date LANGUAGE sql STABLE
  RETURN (moment AT TIME ZONE 'America/Sao_Paulo')::date;

-- Where a piece of information came from. No role is allowed to change it.
CREATE TABLE brain.source (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind text NOT NULL CHECK (kind IN ('conversation', 'note', 'document', 'message', 'web')),
  title text NOT NULL CHECK (length(title) BETWEEN 1 AND 200),
  excerpt text CHECK (length(excerpt) <= 2000),
  sensitivity text NOT NULL DEFAULT 'personal' CHECK (sensitivity IN ('public', 'personal', 'restricted')),
  dated date NOT NULL,
  captured_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE brain.fact (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  -- Names what the fact is about ("main_kiln"), so that two values for the same thing collide.
  key text CHECK (key ~ '^[a-z0-9]+(_[a-z0-9]+)*$' AND length(key) <= 80),
  kind text CHECK (kind IN ('profile', 'experience', 'decision', 'preference', 'reference')),
  title text NOT NULL CHECK (length(title) BETWEEN 1 AND 120),
  body text NOT NULL CHECK (length(body) BETWEEN 1 AND 2000),
  basis text NOT NULL CHECK (basis IN ('documented', 'stated', 'inferred')),
  sensitivity text NOT NULL DEFAULT 'personal' CHECK (sensitivity IN ('public', 'personal', 'restricted')),
  status text NOT NULL DEFAULT 'proposed' CHECK (status IN ('proposed', 'approved', 'rejected', 'superseded')),
  valid_from date,
  -- First day on which the fact no longer holds.
  valid_to date,
  source_id uuid NOT NULL REFERENCES brain.source,
  created_at timestamptz NOT NULL DEFAULT now(),
  -- After this, a proposal can no longer be approved. It is deleted, and so is one that was rejected.
  expires_at timestamptz,
  approved_at timestamptz,
  -- When it stopped being used, whether or not another fact took its place.
  superseded_at timestamptz,
  CHECK (valid_from < valid_to),
  CHECK (status <> 'proposed' OR expires_at IS NOT NULL),
  CONSTRAINT approved_fact_is_complete
    CHECK (status <> 'approved' OR (key IS NOT NULL AND kind IS NOT NULL AND approved_at IS NOT NULL)),
  CONSTRAINT superseded_fact_has_date CHECK ((status = 'superseded') = (superseded_at IS NOT NULL)),
  -- On any given day, at most one approved fact per key.
  CONSTRAINT one_approved_fact_per_key
    EXCLUDE USING gist (key WITH =, daterange(valid_from, valid_to) WITH &&) WHERE (status = 'approved')
);

-- Other sources that support or contradict a fact, besides the one it came from.
CREATE TABLE brain.evidence (
  fact_id uuid NOT NULL REFERENCES brain.fact ON DELETE CASCADE,
  source_id uuid NOT NULL REFERENCES brain.source,
  relation text NOT NULL CHECK (relation IN ('supports', 'contradicts')),
  PRIMARY KEY (fact_id, source_id)
);

-- One source can back several facts. If one of them is restricted, so is the source, or its text would come out
-- through the others. Runs again when someone lowers a source, and never on its own update, which only raises.
CREATE FUNCTION brain.restrict_sources() RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  UPDATE brain.source SET sensitivity = 'restricted'
  WHERE sensitivity <> 'restricted' AND id IN (
    SELECT source_id FROM brain.fact WHERE sensitivity = 'restricted'
    UNION
    SELECT evidence.source_id FROM brain.evidence JOIN brain.fact ON fact.id = fact_id WHERE sensitivity = 'restricted'
  );
  RETURN NULL;
END;
$$;
CREATE TRIGGER restrict_sources AFTER INSERT OR UPDATE OF sensitivity, source_id ON brain.fact
  FOR EACH ROW WHEN (NEW.sensitivity = 'restricted') EXECUTE FUNCTION brain.restrict_sources();
CREATE TRIGGER restrict_sources AFTER INSERT OR UPDATE ON brain.evidence
  FOR EACH ROW EXECUTE FUNCTION brain.restrict_sources();
CREATE TRIGGER restrict_sources AFTER UPDATE OF sensitivity ON brain.source
  FOR EACH ROW WHEN (OLD.sensitivity = 'restricted') EXECUTE FUNCTION brain.restrict_sources();

-- Whole texts, for when the wording matters: a profile, a style guide, a career history.
CREATE TABLE brain.document (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  key text NOT NULL CHECK (key ~ '^[a-z0-9]+(_[a-z0-9]+)*$'),
  version int NOT NULL DEFAULT 1 CHECK (version > 0),
  kind text NOT NULL CHECK (kind IN ('profile', 'style_guide', 'career', 'other')),
  title text NOT NULL CHECK (length(title) BETWEEN 1 AND 120),
  -- Markdown.
  body text NOT NULL CHECK (length(body) BETWEEN 1 AND 50000),
  sensitivity text NOT NULL DEFAULT 'personal' CHECK (sensitivity IN ('public', 'personal', 'restricted')),
  status text NOT NULL DEFAULT 'proposed' CHECK (status IN ('proposed', 'approved', 'rejected', 'superseded')),
  created_at timestamptz NOT NULL DEFAULT now(),
  approved_at timestamptz,
  UNIQUE (key, version),
  CHECK (status <> 'approved' OR approved_at IS NOT NULL)
);
CREATE UNIQUE INDEX one_approved_document_per_key ON brain.document (key) WHERE status = 'approved';

CREATE TABLE brain.project (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  key text NOT NULL UNIQUE CHECK (key ~ '^[a-z0-9]+(_[a-z0-9]+)*$'),
  title text NOT NULL CHECK (length(title) BETWEEN 1 AND 120),
  state text NOT NULL CHECK (state IN ('active', 'paused', 'done')),
  goal text NOT NULL,
  next_step text,
  last_progress text,
  sensitivity text NOT NULL DEFAULT 'personal' CHECK (sensitivity IN ('public', 'personal', 'restricted')),
  updated_on date NOT NULL DEFAULT brain.local_date()
);

-- What was searched and which memories came back, to learn later what is useful. It holds the text of the
-- searches, so only the owner's side can read it.
CREATE TABLE brain.usage (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  used_at timestamptz NOT NULL DEFAULT now(),
  client text,
  queries text[] NOT NULL,
  returned uuid[] NOT NULL
);
