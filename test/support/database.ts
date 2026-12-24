// A database for the tests: PGlite (Postgres compiled to WebAssembly) in memory, with the same migrations and
// fictional data as Neon.
import { PGlite, type Results } from '@electric-sql/pglite';
import { btree_gist } from '@electric-sql/pglite/contrib/btree_gist';
import { unaccent } from '@electric-sql/pglite/contrib/unaccent';
import { vector } from '@electric-sql/pglite-pgvector';
import type { Database } from '../../db/connect.ts';
import { migrate } from '../../db/migrate.ts';
import { seed } from '../../db/seed.ts';
import { fakeEmbedding } from './fake-ai.ts';

export type Role = 'brain_mcp' | 'brain_review' | 'owner';

export interface TestDatabase extends Database {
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

export async function openTestDatabase(): Promise<TestDatabase> {
  const db = await PGlite.create({ extensions: { btree_gist, unaccent, vector } });
  // Without this, SET LOCAL SESSION AUTHORIZATION below would not be undone at the end of its transaction.
  await db.exec('SET SESSION AUTHORIZATION postgres');
  const database: Database = {
    exec: (sql) => db.exec(sql),
    query: (sql, params) => db.query(sql, params),
  };
  await migrate(database);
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
