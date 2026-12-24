// A database for the tests: PGlite (Postgres compiled to WebAssembly) in memory, with the same migrations and
// fictional data as Neon.
import { readFileSync, writeFileSync } from 'node:fs';
import type { PGlite, Results } from '@electric-sql/pglite';
import type { Database } from '../../db/connect.ts';
import { migrate } from '../../db/migrate.ts';
import { openPglite } from '../../db/pglite.ts';
import { seed } from '../../db/seed.ts';
import { fakeEmbedding } from './fake-ai.ts';

export type Role = 'brain_mcp' | 'brain_review' | 'brain_backup' | 'owner';

export interface TestDatabase extends Database {
  pglite: PGlite;
  close(): Promise<void>;
  /** Runs statements in one transaction, as someone who logged in with that role. Returns the last result. */
  as(
    role: Role,
    statements: Statement[],
    options?: { raw?: boolean; undo?: boolean },
  ): Promise<Results<never>>;
}
export type Statement = string | { query: string; params?: unknown[] };

// Neon sends values as text and lets the driver convert them.
const asText = new Proxy({}, { get: () => String });

/** Postgres with the migrations and no data. Creating it takes seconds, so mutations.ts does that once and saves it. */
async function openEmpty(): Promise<PGlite> {
  const { TEST_SNAPSHOT } = process.env;
  if (TEST_SNAPSHOT) return openPglite({ loadDataDir: new Blob([readFileSync(TEST_SNAPSHOT)]) });
  const db = await openPglite();
  await migrate({ exec: (sql) => db.exec(sql), query: (sql, params) => db.query(sql, params) });
  return db;
}

export async function saveSnapshot(file: string): Promise<void> {
  const db = await openEmpty();
  writeFileSync(file, Buffer.from(await (await db.dumpDataDir('none')).arrayBuffer()));
  await db.close();
}

export async function openTestDatabase(): Promise<TestDatabase> {
  const db = await openEmpty();
  // Without this, SET LOCAL SESSION AUTHORIZATION below would not be undone at the end of its transaction.
  await db.exec('SET SESSION AUTHORIZATION postgres');
  const database: Database = {
    exec: (sql) => db.exec(sql),
    query: (sql, params) => db.query(sql, params),
  };
  // Set by mutations.ts, which breaks one protection at a time to check that some test notices.
  if (process.env.TEST_MUTATION) await db.exec(process.env.TEST_MUTATION);
  await seed(database);
  const { rows } = await db.query<{ id: number; text: string }>(
    `SELECT id, title || ' ' || body AS text FROM brain.passage`,
  );
  await db.query(
    `UPDATE brain.passage SET embedding = new.embedding::vector, embedding_model = '@cf/baai/bge-m3'
     FROM unnest($1::bigint[], $2::text[]) AS new (id, embedding) WHERE passage.id = new.id`,
    [rows.map(({ id }) => id), rows.map(({ text }) => JSON.stringify(fakeEmbedding(text)))],
  );

  return {
    ...database,
    pglite: db,
    close: () => db.close(),
    as: (role, statements, { raw = false, undo = false } = {}) =>
      db.transaction(async (transaction) => {
        // Unlike SET ROLE, this also decides which other roles the session may switch to.
        if (role !== 'owner') await transaction.exec(`SET LOCAL SESSION AUTHORIZATION ${role}`);
        let result: Results<never> = { rows: [], fields: [] };
        for (const statement of statements) {
          const { query, params } = typeof statement === 'string' ? { query: statement } : statement;
          const options = raw ? { rowMode: 'array' as const, parsers: asText, serializers: asText } : {};
          result = await transaction.query(query, params, options);
        }
        if (undo) await transaction.rollback();
        return result;
      }),
  };
}
