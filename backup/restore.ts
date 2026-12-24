// Opens a backup with the private key and restores it.
//   npm run backup:restore -- FILE                  in memory, to prove that it works: changes nothing
//   npm run backup:restore -- FILE --into-neon      into the empty database that .env.local points to
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { type Database, withOwner } from '../db/connect.ts';
import { checksum, readMigrations } from '../db/migrate.ts';
import { unseal } from './archive.ts';
import { type Copy, rehearse, restore } from './copy.ts';
import { BackupError, runForOwner } from './error.ts';
import { ask } from './prompt.ts';

/** What the owner can compare with what they remember. */
async function summarize(database: Database): Promise<string> {
  const { rows } = await database.query<{ line: string }>(`
    SELECT rpad(status || ' facts', 20) || count(*) AS line FROM brain.fact GROUP BY status
    UNION ALL SELECT rpad('documents', 20) || count(*) FROM brain.document
    UNION ALL SELECT rpad('projects', 20) || count(*) FROM brain.project
    UNION ALL SELECT rpad('searches', 20) || count(*) FROM brain.usage
    UNION ALL SELECT rpad('newest fact', 20) || coalesce(brain.local_date(max(created_at))::text, 'none') FROM brain.fact`);
  return rows.map(({ line }) => `  ${line}`).join('\n');
}

/** Fills an empty Neon database. The copy may be older than this repository, whose other migrations come afterwards. */
export async function restoreInto(database: Database, copy: Copy): Promise<void> {
  const known = new Map(readMigrations().map((migration) => [migration.name, checksum(migration)]));
  const strange = copy.migrations.find((migration) => known.get(migration.name) !== checksum(migration));
  if (strange) {
    throw new BackupError(`${strange.name} is not the one of this repository. Nothing was changed.`);
  }
  const { rows } = await database.query<{ used: boolean }>(
    `SELECT to_regnamespace('brain') IS NOT NULL AS used`,
  );
  if (rows[0]?.used) throw new BackupError('This database already has a memory. Nothing was changed.');
  await restore(copy, database);
}

if (import.meta.main) {
  await runForOwner(async () => {
    const { values, positionals } = parseArgs({
      allowPositionals: true,
      options: { 'into-neon': { type: 'boolean' }, production: { type: 'boolean' } },
    });
    const [path] = positionals;
    if (!path) throw new BackupError('Say which file to restore');
    const file = readFileSync(path);
    console.log(`SHA-256 of the file: ${createHash('sha256').update(file).digest('hex')}`);
    const copy = await unseal(file, await ask('Private key (it will not appear): ', { hidden: true }));
    console.log(`Opened. Copied on ${new Date(copy.takenAt).toLocaleString()}`);
    console.log(await rehearse(copy, summarize));
    console.log('Restored in memory, and every table came back equal.');
    if (values['into-neon']) {
      await withOwner((database) => restoreInto(database, copy));
      console.log('Restored into Neon, and every table came back equal. The roles still have no password.');
    }
  });
}
