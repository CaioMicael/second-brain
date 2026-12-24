-- The daily backup. It has to copy what every other role is kept away from, so this one skips row level security
-- instead of having policies: a table whose policy was forgotten would come out empty without any error, while a table
-- whose permission was forgotten stops the backup.
--
-- A new table has to be granted here too, in the migration that creates it. test/db/access.test.ts checks that.

DO $$
BEGIN
  -- Like the others, it cannot log in until the owner gives it a password with `npm run db:password`.
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'brain_backup') THEN CREATE ROLE brain_backup NOLOGIN; END IF;
  EXECUTE format('GRANT CONNECT ON DATABASE %I TO brain_backup', current_database());
END;
$$;
ALTER ROLE brain_backup BYPASSRLS;

GRANT USAGE ON SCHEMA brain TO brain_backup;
GRANT SELECT ON brain.source, brain.fact, brain.evidence, brain.document, brain.project, brain.usage, brain.migration
  TO brain_backup;
-- The counter behind the IDs of brain.usage. Without it, a restored database would start again from 1 and collide.
GRANT SELECT ON SEQUENCE brain.usage_id_seq TO brain_backup;
-- Not brain.passage: triggers rebuild it from the rest.
