import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { removeTestRows } from '../../db/seed.ts';
import { DatabaseError, type Query } from '../../src/database.ts';
import { proposeMemory } from '../../src/memory.ts';
import {
  approve,
  clearExpired,
  factsWithKey,
  getFact,
  reject,
  retire,
  type Seen,
} from '../../src/review/facts.ts';
import { openTarget, type Target } from './target.ts';

let db: Target;
beforeAll(async () => {
  db = await openTarget();
}, 60_000);
afterAll(() => db.close());
beforeEach(() =>
  removeTestRows({
    exec: (query) => db.as('owner', query),
    query: async <Row>(query: string, params: unknown[] = []) => ({
      rows: (await db.as('owner', { query, params })) as Row[],
    }),
  }),
);

/** Queries as the Workers do: one statement each, with nothing but the code of an error. */
const queryAs =
  (role: 'brain_mcp' | 'brain_review'): Query =>
  async <Row>(query: string, params: unknown[]) =>
    (await db.as(role, { query, params }).catch((error: { code?: string }) => {
      throw new DatabaseError(String(error.code), true, false);
    })) as Row[];
const review = queryAs('brain_review');

const propose = async (key = 'teste') => {
  const proposal = { title: `Teste ${key}`, text: 'Um texto fictício.', key, kind: 'decision' };
  return (await proposeMemory(queryAs('brain_mcp'), proposal, 'test')).id;
};
const seen = async (id: string): Promise<Seen> => {
  const fact = await getFact(review, id);
  if (!fact) throw new Error('Not visible');
  return { id, version: fact.version };
};
const fields = (key = 'teste') => ({ key, kind: 'decision', title: 'Teste', body: 'Um texto revisto.' });
const approved = async (key = 'teste') => {
  const id = await propose(key);
  expect(await approve(review, await seen(id), fields(key), [])).toBe('done');
  return id;
};
const statuses = async (...ids: string[]) => {
  const rows = await db.as('owner', {
    query: 'SELECT id, status FROM brain.fact WHERE id = ANY ($1)',
    params: [ids],
  });
  return ids.map((id) => rows.find((row) => row.id === id)?.status);
};
const set = (id: string, change: string) =>
  db.as('owner', `UPDATE brain.fact SET ${change} WHERE id = '${id}'`);
const RETIRED = `status = 'superseded', superseded_at = now()`;

/** How many rows a change by the review role reaches. Undone at the end. */
const reached = async (change: string) => {
  const [row] = await db.dryRun(
    'brain_review',
    `WITH changed AS (${change} RETURNING 1) SELECT count(*)::int AS count FROM changed`,
  );
  return row?.count;
};

describe('the database', () => {
  const approval = (id: string) =>
    `UPDATE brain.fact SET status = 'approved', approved_at = now() WHERE id = '${id}'`;
  const rejection = (id: string) => `UPDATE brain.fact SET status = 'rejected' WHERE id = '${id}'`;

  it('lets the review role decide about a proposal only until it expires', async () => {
    const id = await propose();
    expect([await reached(approval(id)), await reached(rejection(id))]).toEqual([1, 1]);
    await set(id, 'expires_at = now()');
    expect([await reached(approval(id)), await reached(rejection(id))]).toEqual([0, 0]);
  });

  it('keeps what was rejected that way', async () => {
    const id = await propose();
    await set(id, `status = 'rejected'`);
    expect(await reached(approval(id))).toBe(0);
    expect(await reached(`UPDATE brain.fact SET status = 'proposed' WHERE id = '${id}'`)).toBe(0);
  });

  it('refuses to change a proposal without deciding, or to make a proposal of something else', async () => {
    const edit = `UPDATE brain.fact SET body = 'x' WHERE id = '${await propose()}'`;
    await expect(reached(edit)).rejects.toThrow('violates row-level security policy');
    const back = `UPDATE brain.fact SET status = 'proposed' WHERE id = '${await approved()}'`;
    await expect(reached(back)).rejects.toThrow('violates row-level security policy');
  });

  it('lets the review role delete only proposals that expired, rejected or not', async () => {
    const [pending, rejected, current, old] = [
      await propose(),
      await propose(),
      await approved('teste_a'),
      await approved('teste_b'),
    ];
    await set(rejected, `status = 'rejected'`);
    await set(old, RETIRED);
    const remove = (id: string) => reached(`DELETE FROM brain.fact WHERE id = '${id}'`);
    expect(await Promise.all([pending, rejected, current, old].map(remove))).toEqual([0, 0, 0, 0]);
    for (const id of [pending, rejected, current, old]) await set(id, 'expires_at = now()');
    expect(await Promise.all([pending, rejected, current, old].map(remove))).toEqual([1, 1, 0, 0]);
  });

  it('lets the review role delete only conversations, and none that a fact uses', async () => {
    const id = await propose();
    const source = `(SELECT source_id FROM brain.fact WHERE id = '${id}')`;
    await expect(reached(`DELETE FROM brain.source WHERE id = ${source}`)).rejects.toThrow('foreign key');
    expect(await reached(`DELETE FROM brain.source WHERE kind <> 'conversation'`)).toBe(0);
  });

  // A change without a WHERE never reads the rows, so only the policy of the change itself applies.
  it('keeps the review role away from restricted facts, even when it does not look', async () => {
    const [before] = await db.as('owner', `SELECT id, body FROM brain.fact WHERE sensitivity = 'restricted'`);
    const after = (change: string) =>
      db.dryRun(
        'owner',
        'GRANT brain_review TO CURRENT_USER WITH SET TRUE',
        'SET LOCAL ROLE brain_review',
        change,
        'RESET ROLE',
        `SELECT id, body FROM brain.fact WHERE sensitivity = 'restricted'`,
      );
    expect(before).toBeDefined();
    expect(
      await after(`UPDATE brain.fact SET status = 'rejected', superseded_at = NULL, body = 'x'`),
    ).toEqual([before]);
    const passage = `INSERT INTO brain.passage (fact_id, position, title, body) VALUES ('${before?.id}', 9, 'x', 'x')`;
    await expect(db.dryRun('brain_review', passage)).rejects.toThrow('violates row-level security policy');
  });

  it('keeps the review role away from the passages of documents', async () => {
    const [document] = await db.as('owner', 'SELECT id FROM brain.document LIMIT 1');
    const passage = `INSERT INTO brain.passage (document_id, position, title, body) VALUES ('${document?.id}', 99, 'x', 'x')`;
    await expect(db.dryRun('brain_review', passage)).rejects.toThrow('violates row-level security policy');
    expect(await reached('DELETE FROM brain.passage WHERE document_id IS NOT NULL')).toBe(0);
  });

  it('requires a date for what is out of use, and only for that', async () => {
    const id = await approved();
    await expect(set(id, `status = 'superseded'`)).rejects.toThrow('check constraint');
    await expect(set(id, 'superseded_at = now()')).rejects.toThrow('check constraint');
  });
});

describe('approving', () => {
  it('replaces the fact that has the key, in one step', async () => {
    const old = await approved();
    const id = await propose();
    expect((await factsWithKey(review, 'teste', id)).map((fact) => fact.id)).toEqual([old]);
    expect(await approve(review, await seen(id), fields(), [])).toBe('key_taken');
    expect(await statuses(old, id)).toEqual(['approved', 'proposed']);
    expect(await approve(review, await seen(id), fields(), [await seen(old)])).toBe('done');
    expect(await statuses(old, id)).toEqual(['superseded', 'approved']);
  });

  it('replaces also a fact whose period ended, which would collide too', async () => {
    const old = await approved();
    await set(old, `valid_from = '2020-01-01', valid_to = '2021-01-01'`);
    const id = await propose();
    expect(await approve(review, await seen(id), fields(), [])).toBe('key_taken');
    expect((await factsWithKey(review, 'teste', id)).map((fact) => fact.id)).toEqual([old]);
    expect(await approve(review, await seen(id), fields(), [await seen(old)])).toBe('done');
  });

  it('does all or nothing when anything is not as the owner saw it', async () => {
    const [first, second] = [await approved(), await propose()];
    await set(first, `valid_to = '2021-01-01'`);
    await set(second, `status = 'approved', approved_at = now(), valid_from = '2021-01-01'`);
    const id = await propose();
    const both = [await seen(first), await seen(second)];
    const proposal = await seen(id);

    // One of the two facts to replace changed.
    await set(second, `body = 'Outro texto'`);
    expect(await approve(review, proposal, fields(), both)).toBe('changed');
    expect(await statuses(first, second, id)).toEqual(['approved', 'approved', 'proposed']);

    // One of them was not on the screen.
    expect(await approve(review, proposal, fields(), [await seen(first)])).toBe('key_taken');
    // They have another key.
    const now = [await seen(first), await seen(second)];
    expect(await approve(review, proposal, fields('outra'), now)).toBe('changed');
    // The proposal changed, was decided or expired.
    await set(id, `body = 'Outro texto'`);
    expect(await approve(review, proposal, fields(), now)).toBe('changed');
    await set(id, 'expires_at = now()');
    const [{ version = '' } = {}] = (await db.as(
      'owner',
      `SELECT xmin::text AS version FROM brain.fact WHERE id = '${id}'`,
    )) as { version: string }[];
    expect(await approve(review, { id, version }, fields(), now)).toBe('changed');
    expect(await statuses(first, second, id)).toEqual(['approved', 'approved', 'proposed']);

    await set(id, `expires_at = now() + interval '1 day'`);
    expect(await approve(review, await seen(id), fields(), now)).toBe('done');
    expect(await statuses(first, second, id)).toEqual(['superseded', 'superseded', 'approved']);
  });

  it('cannot be used on something that is not a proposal', async () => {
    const id = await approved();
    expect(await approve(review, await seen(id), fields('outra'), [])).toBe('changed');
    expect(await reject(review, [await seen(id)])).toBe(0);
    const old = await seen(id);
    expect(await retire(review, old)).toBe('done');
    expect(await retire(review, old)).toBe('changed');
  });
});

it('clears what expired with its conversation, and leaves one that is still evidence', async () => {
  const [expired, evidence, pending] = [await propose(), await propose(), await propose()];
  await db.as(
    'owner',
    `INSERT INTO brain.evidence SELECT (SELECT id FROM brain.fact WHERE key = 'forno_principal'), source_id, 'supports'
     FROM brain.fact WHERE id = '${evidence}'`,
  );
  await set(expired, 'expires_at = now()');
  await set(evidence, 'expires_at = now()');
  expect(await clearExpired(review)).toEqual({ facts: 2, sources: 1 });
  expect(await statuses(expired, evidence, pending)).toEqual([undefined, undefined, 'proposed']);
  expect(await clearExpired(review)).toEqual({ facts: 0, sources: 0 });
  await db.as(
    'owner',
    `DELETE FROM brain.evidence USING brain.source WHERE source.id = source_id AND source.title = 'conversa (test)'`,
  );
});
