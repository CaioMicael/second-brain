// Applies the files in db/migrations that this database has not seen yet, in order. Safe to run again.
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { type Database, withOwner } from './connect.ts';

const FOLDER = join(import.meta.dirname, 'migrations');
const LOCK = 7_261_944; // Any fixed number: keeps two runs from overlapping.

/** Returns the names of the migrations it applied. */
export async function migrate(database: Database): Promise<string[]> {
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
    for (const name of readdirSync(FOLDER).sort()) {
      const sql = readFileSync(join(FOLDER, name), 'utf8');
      const checksum = createHash('sha256').update(sql).digest('hex');
      if (known.has(name)) {
        if (known.get(name) !== checksum)
          throw new Error(`${name} changed after it was applied. Add a new one.`);
        continue;
      }
      await database.exec('BEGIN');
      try {
        await database.exec(sql);
        await database.query('INSERT INTO brain.migration (name, checksum) VALUES ($1, $2)', [
          name,
          checksum,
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
  await withOwner(async (database, branch) => {
    const applied = await migrate(database);
    console.log(`${branch}: ${applied.length > 0 ? `applied ${applied.join(', ')}` : 'already up to date'}`);
  });
}
