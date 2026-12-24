import { afterAll, beforeAll, expect, it } from 'vitest';
import { migrate } from '../../db/migrate.ts';
import { removeSeed, seed } from '../../db/seed.ts';
import { openTestDatabase, type TestDatabase } from '../support/database.ts';
import { ON_NEON } from './target.ts';

// Not on Neon: it would throw away the embeddings of the development branch.
let db: TestDatabase;
beforeAll(async () => {
  if (!ON_NEON) db = await openTestDatabase();
}, 60_000);
afterAll(() => db?.close());

const count = async () => {
  const { rows } = await db.query(
    `SELECT (SELECT count(*)::int FROM brain.memory) AS memories, (SELECT count(*)::int FROM brain.source) AS sources,
            (SELECT count(*)::int FROM brain.passage) AS passages`,
  );
  return rows[0];
};

it.skipIf(ON_NEON)('migrates and loads the fictional data any number of times', async () => {
  const before = await count();
  expect(await migrate(db)).toEqual([]);
  await seed(db);
  expect(await count()).toEqual(before);
});

it.skipIf(ON_NEON)('refuses to go on when an applied migration was edited', async () => {
  await db.query(`UPDATE brain.migration SET checksum = 'x' WHERE name = '0001_tables.sql'`);
  await expect(migrate(db)).rejects.toThrow('0001_tables.sql changed after it was applied');
});

it.skipIf(ON_NEON)('removes the fictional data and nothing else', async () => {
  await db.query(
    `INSERT INTO brain.project (key, title, state, goal) VALUES ('outro', 'Outro', 'active', 'x')`,
  );
  await removeSeed(db);
  expect(await count()).toEqual({ memories: 1, sources: 0, passages: 1 });
});
