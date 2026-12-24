import { afterAll, beforeAll, expect, it } from 'vitest';
import { checkBranch } from '../../db/connect.ts';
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
            (SELECT count(*)::int FROM brain.passage) AS passages, (SELECT count(*)::int FROM brain.usage) AS searches`,
  );
  return rows[0];
};

it('touches production only when asked, and then nothing else', () => {
  expect(() => checkBranch('production', ['node', 'db/seed.ts'])).toThrow('This is the production branch');
  expect(() => checkBranch('dev', ['node', 'db/seed.ts', '--production'])).toThrow('points to "dev"');
  checkBranch('production', ['node', 'db/seed.ts', '--production']);
  checkBranch('dev', ['node', 'db/seed.ts']);
});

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

it.skipIf(ON_NEON)('removes the fictional data with what the tests left, and nothing else', async () => {
  await db.exec(`
    INSERT INTO brain.source (id, kind, title, dated)
      VALUES ('00000000-0000-4000-8000-000000000001', 'conversation', 'conversa (client.example)', now());
    INSERT INTO brain.fact (title, body, basis, source_id, expires_at)
      VALUES ('Teste', 'Proposta', 'stated', '00000000-0000-4000-8000-000000000001', now());
    INSERT INTO brain.usage (client, queries, returned) SELECT 'claude.ai', '{x}', array_agg(id) FROM brain.fact;
    INSERT INTO brain.usage (client, queries, returned) VALUES ('test', '{x}', '{}'), ('claude.ai', '{x}', '{}');
    INSERT INTO brain.project (key, title, state, goal) VALUES ('outro', 'Outro', 'active', 'x');
  `);
  expect(await removeSeed(db)).toBe(1);
  expect(await count()).toEqual({ memories: 1, sources: 0, passages: 1, searches: 1 });
});

it.skipIf(ON_NEON)('does not load the fictional data next to anything else', async () => {
  await expect(seed(db)).rejects.toThrow('1 rows that are not part of the fictional data');
  expect(await count()).toMatchObject({ memories: 1 });
});
