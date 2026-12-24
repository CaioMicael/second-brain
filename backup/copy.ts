// Takes a copy of the database, and builds the database again from it.
import type { Database } from '../db/connect.ts';
import { checksum, type Migration, migrate, readMigrations } from '../db/migrate.ts';
import { openPglite } from '../db/pglite.ts';
import { BackupError, describeError } from './error.ts';

/** Enough to tell whether two tables hold the same rows. */
interface Table {
  rows: number;
  fingerprint: string;
}
type Tables = Record<string, Table>;

export interface Copy {
  format: 1;
  takenAt: string;
  /** The schema of that day, so that an old copy never depends on finding the right commit. */
  migrations: Migration[];
  tables: Tables;
  /** INSERT statements made by pg_dump. */
  data: string;
}

/** Where a copy comes from. Both functions see the same moment of the database. */
export interface Source {
  database: Database;
  dump(): Promise<string>;
}

// Triggers rebuild the passages, and the migrations write their own record. Everything else has to be in the copy.
const REBUILT = ['passage', 'migration'];

export const DUMP_ARGS = [
  '--data-only',
  '--schema=brain',
  ...REBUILT.map((table) => `--exclude-table=brain.${table}`),
  // Plain statements that any client can run, so restoring needs neither psql nor pg_restore.
  '--column-inserts',
  '--rows-per-insert=100',
];

const PERMISSION_DENIED = '42501';

async function describeTables(database: Database): Promise<Tables> {
  // Without BYPASSRLS, the second setting turns rows that would be left out in silence into an error.
  await database.exec(`SET TimeZone = 'UTC'; SET row_security = off`);
  const { rows: names } = await database.query<{ name: string }>(
    `SELECT relname AS name FROM pg_class
     WHERE relnamespace = 'brain'::regnamespace AND relkind IN ('r', 'p') AND relname <> ALL ($1) ORDER BY 1`,
    [REBUILT],
  );
  const tables: Tables = {};
  for (const { name } of names) {
    try {
      const { rows } = await database.query<Table>(
        `SELECT count(*)::int AS rows,
                encode(sha256(convert_to(coalesce(string_agg(line, E'\\n' ORDER BY line COLLATE "C"), ''), 'UTF8')), 'hex')
                  AS fingerprint
         FROM (SELECT to_jsonb(stored.*)::text AS line FROM brain."${name}" AS stored) AS lines`,
      );
      tables[name] = rows[0] as Table;
    } catch (error) {
      if ((error as { code?: string }).code !== PERMISSION_DENIED) throw error;
      throw new BackupError(`brain_backup cannot read all of brain.${name}. A migration has to allow it.`);
    }
  }
  return tables;
}

async function checkMigrations(database: Database, migrations: Migration[]): Promise<void> {
  const { rows } = await database.query<{ name: string; checksum: string }>(
    'SELECT name, checksum FROM brain.migration ORDER BY name COLLATE "C"',
  );
  const applied = rows.map((row) => `${row.name} ${row.checksum}`);
  const expected = migrations.map((migration) => `${migration.name} ${checksum(migration)}`);
  if (applied.join('\n') !== expected.join('\n')) {
    throw new BackupError(
      'The migrations of the database are not the ones of this commit. Point the backup to the commit that was used on the database.',
    );
  }
}

/** Anything outside the schema would be missing from the copy without a word. */
async function checkNothingOutside(database: Database): Promise<void> {
  const { rows } = await database.query<{ name: string }>(
    `SELECT nspname || '.' || relname AS name FROM pg_class JOIN pg_namespace ON pg_namespace.oid = relnamespace
     WHERE relkind IN ('r', 'p') AND nspname NOT IN ('brain', 'information_schema') AND nspname NOT LIKE 'pg\\_%'`,
  );
  if (rows.length > 0) {
    throw new BackupError(`Tables outside the schema "brain": ${rows.map(({ name }) => name).join(', ')}`);
  }
}

export async function takeCopy({ database, dump }: Source): Promise<Copy> {
  const migrations = readMigrations();
  await checkMigrations(database, migrations);
  await checkNothingOutside(database);
  const tables = await describeTables(database);
  if (!tables.fact?.rows) throw new BackupError('The database has no facts');
  return { format: 1, takenAt: new Date().toISOString(), migrations, tables, data: await dump() };
}

/** Fills an empty database from nothing but the copy. If the result is not equal to the original, no rows stay. */
export async function restore(copy: Copy, database: Database): Promise<void> {
  await migrate(database, copy.migrations);
  await database.exec('BEGIN');
  try {
    await database.exec(copy.data).catch((error) => {
      throw new BackupError(`The copy does not fit its own schema (${describeError(error)})`);
    });
    const restored = await describeTables(database);
    const different = [...new Set([...Object.keys(copy.tables), ...Object.keys(restored)])].filter(
      (name) =>
        copy.tables[name]?.rows !== restored[name]?.rows ||
        copy.tables[name]?.fingerprint !== restored[name]?.fingerprint,
    );
    if (different.length > 0) {
      throw new BackupError(`Restored, but not equal to the original: ${different.sort().join(', ')}`);
    }
    await database.exec('COMMIT');
  } catch (error) {
    await database.exec('ROLLBACK');
    throw error;
  }
}

/** Restores into a Postgres that exists only in the memory of this process, and lets `look` see the result. */
export async function rehearse<T = void>(copy: Copy, look?: (database: Database) => Promise<T>) {
  const pglite = await openPglite();
  const database: Database = {
    exec: (sql) => pglite.exec(sql),
    query: (sql, params) => pglite.query(sql, params),
  };
  try {
    await restore(copy, database);
    return await look?.(database);
  } finally {
    await pglite.close();
  }
}
