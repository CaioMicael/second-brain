// Applies the files in db/migrations that this database has not seen yet, in order. Safe to run again.
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { type Database, withOwner } from './connect.ts';

const FOLDER = join(import.meta.dirname, 'migrations');
const LOCK = 7_261_944; // Any fixed number: keeps two runs from overlapping.

export interface Migration {
  name: string;
  sql: string;
}

export const readMigrations = (): Migration[] =>
  readdirSync(FOLDER)
    .sort()
    .map((name) => ({ name, sql: readFileSync(join(FOLDER, name), 'utf8') }));

export const checksum = ({ sql }: Migration) => createHash('sha256').update(sql).digest('hex');

/** Returns the names of the migrations it applied. */
export async function migrate(database: Database, migrations = readMigrations()): Promise<string[]> {
  await database.query('SELECT pg_advisory_lock($1)', [LOCK]);
  try {
    await database.exec(`
      CREATE SCHEMA IF NOT EXISTS brain;
      CREATE TABLE IF NOT EXISTS brain.migration (
        name text PRIMARY KEY,
        checksum text NOT NULL,
        applied_at timestamptz NOT NULL DEFAULT now()
      );
    `);
    const { rows } = await database.query<{ name: string; checksum: string }>(
      'SELECT name, checksum FROM brain.migration',
    );
    const known = new Map(rows.map(({ name, checksum }) => [name, checksum]));
    const applied: string[] = [];
    for (const migration of migrations) {
      const { name, sql } = migration;
      if (known.has(name)) {
        if (known.get(name) !== checksum(migration))
          throw new Error(`${name} changed after it was applied. Add a new one.`);
        continue;
      }
      await database.exec('BEGIN');
      try {
        await database.exec(sql);
        await database.query('INSERT INTO brain.migration (name, checksum) VALUES ($1, $2)', [
          name,
          checksum(migration),
        ]);
        await database.exec('COMMIT');
      } catch (error) {
        await database.exec('ROLLBACK');
        throw new Error(`${name} failed and was undone`, { cause: error });
      }
      applied.push(name);
    }
    return applied;
  } finally {
    await database.query('SELECT pg_advisory_unlock($1)', [LOCK]);
  }
}

if (import.meta.main) {
  const applied = await withOwner(migrate);
  console.log(applied.length > 0 ? `Applied ${applied.join(', ')}` : 'Already up to date');
}
