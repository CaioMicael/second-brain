// The whole way of a backup, from the database to a restored one, and everything that has to stop it.
//   npm test                 pg_dump and Postgres compiled to WebAssembly
//   npm run test:backup      on the Neon development branch, with the real pg_dump 18 and only what a good day does
import { pgDump } from '@electric-sql/pglite-tools/pg_dump';
import { generateHybridIdentity, generateX25519Identity, identityToRecipient } from 'age-encryption';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { parseRecipients, seal, unseal } from '../../backup/archive.ts';
import { prepareBucket } from '../../backup/bucket.ts';
import { DUMP_ARGS, rehearse, type Source, takeCopy } from '../../backup/copy.ts';
import { openSource } from '../../backup/dump.ts';
import { describeError } from '../../backup/error.ts';
import { restoreInto } from '../../backup/restore.ts';
import { backUp } from '../../backup/run.ts';
import { connectOwner, type Database, roleUrl } from '../../db/connect.ts';
import { openPglite } from '../../db/pglite.ts';
import { openTestDatabase, type TestDatabase } from '../support/database.ts';
import { MASTER, openFakeB2 } from '../support/fake-b2.ts';

const ON_NEON = process.env.MODE === 'neon';

const main = await generateHybridIdentity();
const spare = await generateHybridIdentity();
const recipients = [await identityToRecipient(main), await identityToRecipient(spare)];

let service: Awaited<ReturnType<typeof openFakeB2>>;
let key: Awaited<ReturnType<typeof prepareBucket>>;
let db: TestDatabase;

beforeAll(async () => {
  service = await openFakeB2();
  key = await prepareBucket(MASTER, 'copies-for-tests', service.api);
  if (!ON_NEON) db = await openTestDatabase();
}, 60_000);
afterAll(async () => {
  await db?.close();
  await service.close();
});
beforeEach(() => {
  service.calls.length = 0;
  service.files.clear();
});

/** Undoes `change` afterwards. Between the two, everything runs as the backup role. */
async function asBackup<T>(change: string, undo: string, work: (source: Source) => Promise<T>): Promise<T> {
  const as = (role: string, sql = '') => db.exec(`SET SESSION AUTHORIZATION ${role}; ${sql}`);
  await as('postgres', change);
  await as('brain_backup');
  try {
    return await work({
      database: db,
      dump: async () => {
        const file = await pgDump({ pg: db.pglite, args: DUMP_ARGS });
        // It leaves its transaction open, and here everything shares one connection.
        await db.exec('COMMIT');
        return file.text();
      },
    });
  } finally {
    await as('postgres', undo);
  }
}

async function run(source: Source, settings: Partial<Parameters<typeof backUp>[1]> = {}) {
  const log: string[] = [];
  const options = { log: (line: string) => log.push(line), api: service.api, pause: 0 };
  try {
    await backUp(source, { recipients, b2: key, signal: service.signal, ...settings }, options);
  } catch (error) {
    log.push(`FAILED: ${describeError(error)}`);
  }
  return log;
}

const UPLOAD = ['b2_authorize_account', 'b2_get_upload_url', 'b2_upload_file'];

describe('a good day', () => {
  it('stores a copy that either key opens, and gives the signal last', async () => {
    const source = ON_NEON ? await openSource(roleUrl('brain_backup')) : undefined;
    const log = source ? await run(source) : await asBackup('', '', run);
    await source?.close();
    expect(log).toEqual([
      'Copied',
      'Restored in memory, and every table came back equal',
      expect.stringMatching(/^Stored [\dTZ-]+\.age, SHA-256 [0-9a-f]{64}$/),
      'Signal sent',
    ]);
    expect(service.calls).toEqual([...UPLOAD, 'signal POST']);

    const [name = ''] = service.files.keys();
    const downloaded = new Uint8Array(await (await fetch(`${service.api}/file/${name}`)).arrayBuffer());
    expect(Buffer.from(downloaded).toString('latin1')).toMatch(/^age-encryption\.org\/v1\n/);
    expect(Buffer.from(downloaded).toString('latin1')).not.toContain('forno');
    for (const identity of [main, spare]) {
      const copy = await unseal(downloaded, identity);
      expect(copy.data).toContain('forno');
      const [original] = ON_NEON
        ? await withDevelopment(FINGERPRINT)
        : (await db.query<{ facts: number; passages: number }>(FINGERPRINT)).rows;
      expect(original?.facts).toBeGreaterThan(60);
      expect(await rehearse(copy, async (restored) => (await restored.query(FINGERPRINT)).rows)).toEqual([
        original,
      ]);
    }
  }, 120_000);
});

it.runIf(ON_NEON)(
  'does not notice a search that is recorded in the middle of the copy',
  async () => {
    const source = await openSource(roleUrl('brain_backup'));
    const record = `INSERT INTO brain.usage (client, queries, returned) VALUES ('test', '{in the middle}', '{}')`;
    try {
      const copy = await takeCopy({
        ...source,
        dump: async () => {
          await withDevelopment(record);
          return source.dump();
        },
      });
      expect(copy.data).not.toContain('in the middle');
      await rehearse(copy);
    } finally {
      await source.close();
      await withDevelopment(`DELETE FROM brain.usage WHERE client = 'test'`);
    }
  },
  120_000,
);

const FINGERPRINT = `
  SELECT (SELECT count(*)::int FROM brain.fact) AS facts, (SELECT count(*)::int FROM brain.passage) AS passages,
         (SELECT md5(string_agg(memory_id || title || body, '' ORDER BY memory_id, position)) FROM brain.passage) AS search`;
async function withDevelopment(sql: string) {
  const owner = await connectOwner();
  try {
    return (await owner.query<{ facts: number; passages: number }>(sql)).rows;
  } finally {
    await owner.close();
  }
}

describe.skipIf(ON_NEON)('a copy that is not complete is neither stored nor announced', () => {
  const lose = (pattern: RegExp) => (source: Source) =>
    run({
      ...source,
      dump: async () => {
        const data = await source.dump();
        expect(data).toMatch(pattern);
        return data.replace(pattern, '');
      },
    });

  it.each([
    [
      'one row is missing',
      ['', ''],
      lose(/\n\t\('[^\n]*'supports'\),/),
      'Restored, but not equal to the original: evidence',
    ],
    [
      'a whole table is missing',
      ['', ''],
      lose(/INSERT INTO brain\.project [\s\S]*?\);\n/),
      'Restored, but not equal to the original: project',
    ],
    [
      'what was proposed is missing',
      ['', ''],
      lose(/INSERT INTO brain\.decision [\s\S]*?\);\n/),
      'Restored, but not equal to the original: decision',
    ],
    [
      'the end is missing',
      ['', ''],
      (source: Source) => run({ ...source, dump: async () => (await source.dump()).slice(0, -20_000) }),
      'The copy does not fit its own schema (error 42601)',
    ],
    [
      'a new table was not granted to the backup',
      ['CREATE TABLE brain.extra AS SELECT 1 AS id', 'DROP TABLE brain.extra'],
      run,
      'brain_backup cannot read all of brain.extra. A migration has to allow it.',
    ],
    [
      'a new table was granted, but no migration creates it',
      [
        'CREATE TABLE brain.extra AS SELECT 1 AS id; GRANT SELECT ON brain.extra TO brain_backup',
        'DROP TABLE brain.extra',
      ],
      run,
      'The copy does not fit its own schema (error 42P01)',
    ],
    [
      'a table was created somewhere else',
      ['CREATE TABLE public.notes AS SELECT 1 AS id', 'DROP TABLE public.notes'],
      run,
      'Tables outside the schema "brain": public.notes',
    ],
    [
      'the policies apply to the backup',
      ['ALTER ROLE brain_backup NOBYPASSRLS', 'ALTER ROLE brain_backup BYPASSRLS'],
      run,
      'brain_backup cannot read all of brain.decision. A migration has to allow it.',
    ],
    [
      'the migrations of the database are others',
      [
        `UPDATE brain.migration SET checksum = 'x' || checksum WHERE name = '0002_search.sql'`,
        `UPDATE brain.migration SET checksum = substr(checksum, 2) WHERE name = '0002_search.sql'`,
      ],
      run,
      'The migrations of the database are not the ones of this commit.',
    ],
  ] as const)('%s', async (_, [change, undo], work, message) => {
    const log = await asBackup(change, undo, work);
    expect(log.at(-1)).toMatch(/^FAILED: /);
    expect(log.at(-1)).toContain(message);
    expect(service.calls).toEqual([]);
  });

  it('there are no facts', async () => {
    const empty = await openPglite();
    const { migrate } = await import('../../db/migrate.ts');
    const database: Database = {
      exec: (sql) => empty.exec(sql),
      query: (sql, params) => empty.query(sql, params),
    };
    await migrate(database);
    const log = await run({ database, dump: async () => '' });
    await empty.close();
    expect(log).toEqual(['FAILED: The database has no facts']);
    expect(service.calls).toEqual([]);
  });
});

describe.skipIf(ON_NEON)('a copy that does not get there is not announced', () => {
  it.each([
    ['the key was deleted', { b2: { id: 'gone', secret: 'gone' } }, 'B2 refused (sign-in): 401 unauthorized'],
    ['the free space is over', 'b2_upload_file 403 cap_exceeded', 'B2 refused (upload): 403 cap_exceeded'],
    ['B2 is down for too long', 'b2_get_upload_url 503 service_unavailable', '503 service_unavailable'],
  ] as const)('%s', async (_, problem, message) => {
    if (typeof problem === 'string') {
      const [operation = '', status, code = ''] = problem.split(' ');
      service.failures.set(
        operation,
        [1, 2, 3].map(() => [Number(status), code]),
      );
    }
    const log = await asBackup('', '', (source) => run(source, typeof problem === 'string' ? {} : problem));
    service.failures.clear();
    expect(log.at(-1)).toMatch(/^FAILED: B2 refused/);
    expect(log.at(-1)).toContain(message);
    expect(service.files.size).toBe(0);
    expect(service.calls).not.toContain('signal POST');
  });

  it('says so when Healthchecks.io does not know the address, although it answers 200', async () => {
    const wrong = { signal: `${service.api}/signal/00000000-0000-4000-8000-000000000000` };
    const log = await asBackup('', '', (source) => run(source, wrong));
    expect(log.at(-1)).toBe('FAILED: The copy is stored, but Healthchecks.io did not confirm the signal');
    expect(service.files.size).toBe(1);
  });
});

describe.skipIf(ON_NEON)('restoring into a real database', () => {
  let database: Database & { close(): Promise<void> };
  beforeEach(async () => {
    const empty = await openPglite();
    database = {
      exec: (sql) => empty.exec(sql),
      query: (sql, params) => empty.query(sql, params),
      close: () => empty.close(),
    };
    return () => database.close();
  });
  const copy = () => asBackup('', '', takeCopy);

  it('brings back the rows, the search and the limits of the roles, and goes on counting', async () => {
    await db.exec(
      `INSERT INTO brain.usage (client, queries, returned) VALUES ('a', '{x}', '{}'), ('b', '{x}', '{}')`,
    );
    await restoreInto(database, await copy());
    const { rows } = await database.query(
      `INSERT INTO brain.usage (client, queries, returned) VALUES ('c', '{x}', '{}') RETURNING id::int`,
    );
    expect(rows).toEqual([{ id: 3 }]);
    expect((await database.query(FINGERPRINT)).rows).toEqual((await db.query(FINGERPRINT)).rows);
    await database.exec('SET row_security = on; SET SESSION AUTHORIZATION brain_mcp');
    await expect(database.query('SELECT * FROM brain.usage')).rejects.toThrow('permission denied');
    await database.exec('SET SESSION AUTHORIZATION postgres');
  });

  it('refuses one that has a memory', async () => {
    await expect(restoreInto(db, await copy())).rejects.toThrow('already has a memory. Nothing was changed.');
  });

  it('refuses a schema that is not the one of this repository', async () => {
    const forged = await copy();
    forged.migrations = forged.migrations.map(({ name, sql }) => ({ name, sql: `${sql}\n` }));
    await expect(restoreInto(database, forged)).rejects.toThrow(
      '0001_tables.sql is not the one of this repository',
    );
    const { rows } = await database.query(`SELECT to_regnamespace('brain') AS brain`);
    expect(rows).toEqual([{ brain: null }]);
  });

  it('keeps no rows when they are not the ones that were copied', async () => {
    const changed = await copy();
    changed.data = changed.data.replace('ateliê', 'escritório');
    await expect(restoreInto(database, changed)).rejects.toThrow('not equal to the original');
    expect((await database.query('SELECT count(*)::int AS facts FROM brain.fact')).rows).toEqual([
      { facts: 0 },
    ]);
  });
});

describe.skipIf(ON_NEON)('the file', () => {
  const copy = { format: 1, takenAt: '', migrations: [], tables: {}, data: 'x'.repeat(200_000) } as const;
  const content = () => ({
    ...copy,
    migrations: [],
    data: Array.from({ length: 9_000 }, Math.random).join(),
  });

  it('opens only with one of the two keys', async () => {
    const file = await seal(content(), recipients);
    const stranger = await generateHybridIdentity();
    await expect(unseal(file, stranger)).rejects.toThrow('This key does not open this file');
    await expect(unseal(file, main.slice(0, -1))).rejects.toThrow('That is not a complete private key');
  });

  it.each([
    ['was cut near the end', (file: Uint8Array) => file.slice(0, -1)],
    ['was cut between two blocks', (file: Uint8Array) => file.slice(0, -(file.length % 65_552))],
    ['was cut near the start', (file: Uint8Array) => file.slice(0, 500)],
    ['has another byte', (file: Uint8Array) => file.with(file.length - 100, (file.at(-100) ?? 0) ^ 1)],
    ['is something else', () => new TextEncoder().encode('<!DOCTYPE html>')],
    ['is empty', () => new Uint8Array()],
  ])('is refused when it %s', async (_, damage) => {
    const file = damage(await seal(content(), recipients));
    await expect(unseal(file, main)).rejects.toThrow('The file is damaged, incomplete or not a backup');
  });

  it('needs two different post-quantum keys', async () => {
    const [first, second] = recipients;
    expect(parseRecipients(`# main\r\n${first}\r\n\r\n# spare\r\n${second}\r\n`)).toEqual(recipients);
    expect(() => parseRecipients(`${first}\n${first}`)).toThrow('Two different public keys are needed');
    expect(() => parseRecipients('')).toThrow('Two different public keys are needed');
    const old = await identityToRecipient(await generateX25519Identity());
    expect(() => parseRecipients(`${first}\n${old}`)).toThrow('not a post-quantum age key');
    expect(() => parseRecipients(`${first}\n${main}`)).toThrow('not a post-quantum age key');
    await expect(seal(content(), [String(first), `${second?.slice(0, -1)}q`])).rejects.toThrow();
  });
});
