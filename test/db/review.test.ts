import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { removeTestRows } from '../../db/seed.ts';
import { DatabaseError, type Query } from '../../src/database.ts';
import { proposeMemory } from '../../src/memory.ts';
import {
  approve,
  areWaiting,
  clearExpired,
  correct,
  findRelated,
  getFact,
  readQueue,
  readRecent,
  reject,
  restore,
  retire,
  type Seen,
  undo,
} from '../../src/review/facts.ts';
import { ON_NEON, openTarget, type Target } from './target.ts';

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
const fields = (key = 'teste') => ({ key, kind: 'reference', title: 'Outro', body: 'Um texto revisto.' });
const approved = async (key = 'teste') => {
  const id = await propose(key);
  expect(await approve(review, await seen(id), fields(key), [])).toBe('done');
  return id;
};
const rejected = async (key = 'teste') => {
  const id = await propose(key);
  expect(await reject(review, [await seen(id)])).toEqual([{ id }]);
  return id;
};
const superseded = async (key = 'teste') => {
  const id = await approved(key);
  expect(await retire(review, await seen(id))).toBe('done');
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
const age = (id: string, time: string) =>
  db.as(
    'owner',
    `UPDATE brain.decision SET decided_at = decided_at - interval '${time}' WHERE fact_id = '${id}'`,
  );
const holders = async (key: string, except: string) =>
  (await findRelated(review, key, except))?.filter((fact) => fact.key === key).map(({ id }) => id);

/** How many rows a change by the review role reaches. Undone at the end. */
const reached = async (change: string) => {
  const [row] = await db.dryRun(
    'brain_review',
    `WITH changed AS (${change} RETURNING 1) SELECT count(*)::int AS count FROM changed`,
  );
  return row?.count;
};

const DATES: Record<string, string> = {
  approved: ', approved_at = now(), superseded_at = NULL',
  superseded: ', superseded_at = now()',
};
const move = (id: string, to: string) =>
  `UPDATE brain.fact SET status = '${to}'${DATES[to] ?? ''} WHERE id = '${id}'`;

describe('what may happen to a fact', () => {
  const START = { proposed: propose, approved, rejected, superseded };
  type Status = keyof typeof START;
  const ALL = Object.keys(START) as Status[];
  const ALLOWED: Record<Status, Status[]> = {
    proposed: ['approved', 'rejected'],
    // The last one of each only until a day after the decision.
    approved: ['approved', 'superseded', 'proposed'],
    rejected: ['proposed'],
    superseded: ['approved'],
  };

  it.each(ALL.flatMap((from) => ALL.map((to) => [from, to] as const)))('from %s to %s', async (from, to) => {
    const id = await START[from]();
    const attempt = reached(move(id, to));
    if (ALLOWED[from].includes(to)) expect(await attempt).toBe(1);
    else await expect(attempt).rejects.toThrow(`A fact cannot go from ${from} to ${to}`);
  });

  it('has nothing else: a proposal, a rejected one and one out of use keep their text', async () => {
    for (const start of [propose, rejected, superseded]) {
      const edit = `UPDATE brain.fact SET body = 'x' WHERE id = '${await start()}'`;
      await expect(reached(edit)).rejects.toThrow('A fact cannot go from');
    }
  });

  it.each([
    ['approved', approved],
    ['rejected', rejected],
  ])('a decision that is a day old stays: %s', async (_, start) => {
    const id = await start();
    await age(id, '23 hours');
    expect(await reached(move(id, 'proposed'))).toBe(1);
    await age(id, '1 hour');
    await expect(reached(move(id, 'proposed'))).rejects.toThrow('This decision can no longer be undone');
    expect(await undo(review, [await seen(id)])).toEqual({ outcome: 'changed', restored: [] });
  });

  // now() is the moment when a transaction began.
  it('a transaction that stays open does not have more time', async () => {
    // On Neon, opening the transaction takes a while too.
    const wait = ON_NEON ? 2 : 0.2;
    const soon = `clock_timestamp() + interval '${wait} seconds'`;
    const late = (change: string) =>
      db.dryRun(
        'brain_review',
        'SELECT now()',
        `SELECT pg_sleep(${wait + 0.1})`,
        `WITH changed AS (${change} RETURNING 1) SELECT count(*)::int AS count FROM changed`,
      );
    const id = await approved();
    await db.as(
      'owner',
      `UPDATE brain.decision SET decided_at = ${soon} - interval '1 day' WHERE fact_id = '${id}'`,
    );
    await expect(late(move(id, 'proposed'))).rejects.toThrow('This decision can no longer be undone');
    const waiting = await propose('teste_b');
    await set(waiting, `expires_at = ${soon}`);
    expect(await late(move(waiting, 'approved'))).toEqual([{ count: 0 }]);
  });

  it('a decision is final once the fact was corrected', async () => {
    const id = await approved();
    const before = await seen(id);
    expect(await correct(review, before, { ...fields(), body: 'Corrigido.' })).toBe('done');
    await expect(reached(move(id, 'proposed'))).rejects.toThrow('This decision can no longer be undone');
    expect((await undo(review, [await seen(id)])).outcome).toBe('changed');
    expect((await getFact(review, id))?.body).toBe('Corrigido.');
    expect((await readRecent(review, null)).decisions.map((decision) => decision.id)).not.toContain(id);
  });

  it('what was approved without the page, like the first load of data, never becomes a proposal', async () => {
    const [fact] = await db.as('owner', `SELECT id FROM brain.fact WHERE key = 'forno_principal'`);
    const back = `UPDATE brain.fact SET status = 'proposed', expires_at = expires_at WHERE id = '${fact?.id}'`;
    await expect(reached(back)).rejects.toThrow('permission denied');
    await expect(reached(move(String(fact?.id), 'proposed'))).rejects.toThrow('can no longer be undone');
  });

  it('nothing is decided or undone after the proposal expired', async () => {
    const [waiting, no, yes] = [await propose(), await rejected(), await approved()];
    for (const id of [waiting, no, yes]) await set(id, 'expires_at = now()');
    expect(await reached(move(waiting, 'approved'))).toBe(0);
    expect(await reached(move(waiting, 'rejected'))).toBe(0);
    expect(await reached(move(no, 'proposed'))).toBe(0);
    await expect(reached(move(yes, 'proposed'))).rejects.toThrow('violates row-level security policy');
    // What was approved goes on as before.
    expect(await reached(move(yes, 'superseded'))).toBe(1);
  });

  it('the review role cannot give an old fact a decision made now, or a proposal other words', async () => {
    const copy = (id: string, text = 'body') =>
      `INSERT INTO brain.decision (fact_id, key, kind, title, body)
       SELECT id, key, kind, title, ${text} FROM brain.fact WHERE id = '${id}'`;
    const refused = 'violates row-level security policy';
    const old = await approved();
    await db.as('owner', `DELETE FROM brain.decision WHERE fact_id = '${old}'`);
    await expect(reached(copy(old))).rejects.toThrow(refused);
    const waiting = await propose('outra');
    await expect(reached(copy(waiting, `'x'`))).rejects.toThrow(refused);
    const date = `INSERT INTO brain.decision (fact_id, title, body, decided_at) VALUES ('${waiting}', 'x', 'x', now())`;
    await expect(reached(date)).rejects.toThrow('permission denied');
    await expect(reached(`UPDATE brain.decision SET decided_at = now()`)).rejects.toThrow(
      'permission denied',
    );
  });

  it('the review role deletes only what expired without being approved', async () => {
    const all = [
      await propose(),
      await rejected('teste_a'),
      await approved('teste_b'),
      await superseded('teste_c'),
    ];
    const remove = (id: string) => reached(`DELETE FROM brain.fact WHERE id = '${id}'`);
    const removed = async () => {
      const counts = [];
      for (const id of all) counts.push(await remove(id));
      return counts;
    };
    expect(await removed()).toEqual([0, 0, 0, 0]);
    for (const id of all) await set(id, 'expires_at = now()');
    expect(await removed()).toEqual([1, 1, 0, 0]);
  });

  it('the review role deletes only conversations, and none that a fact uses', async () => {
    const id = await propose();
    const source = `(SELECT source_id FROM brain.fact WHERE id = '${id}')`;
    await expect(reached(`DELETE FROM brain.source WHERE id = ${source}`)).rejects.toThrow('foreign key');
    expect(await reached(`DELETE FROM brain.source WHERE kind <> 'conversation'`)).toBe(0);
  });

  // A change without a WHERE never reads the rows, so only the policy of the change itself applies.
  it('restricted facts are out of reach, even for a change that does not look', async () => {
    const restricted = `SELECT id, body FROM brain.fact WHERE sensitivity = 'restricted'`;
    const [before] = await db.as('owner', restricted);
    const after = await db.dryRun(
      'owner',
      'GRANT brain_review TO CURRENT_USER WITH SET TRUE',
      `DELETE FROM brain.fact WHERE status <> 'approved'`,
      'SET LOCAL ROLE brain_review',
      `UPDATE brain.fact SET body = 'x'`,
      'RESET ROLE',
      restricted,
    );
    expect(before).toBeDefined();
    expect(after).toEqual([before]);
    const passage = `INSERT INTO brain.passage (fact_id, position, title, body) VALUES ('${before?.id}', 9, 'x', 'x')`;
    await expect(db.dryRun('brain_review', passage)).rejects.toThrow('violates row-level security policy');
  });

  it('what was proposed is out of reach too, once the fact is restricted', async () => {
    const id = await approved();
    const proposed = `SELECT body FROM brain.decision WHERE fact_id = '${id}'`;
    expect(await db.as('brain_review', proposed)).toEqual([{ body: 'Um texto fictício.' }]);
    await set(id, `sensitivity = 'restricted'`);
    expect(await db.as('brain_review', proposed)).toEqual([]);
    const left = await db.dryRun(
      'owner',
      'GRANT brain_review TO CURRENT_USER WITH SET TRUE',
      'SET LOCAL ROLE brain_review',
      'DELETE FROM brain.decision',
      'RESET ROLE',
      proposed,
    );
    expect(left).toHaveLength(1);
  });

  it('the passages of documents are out of reach', async () => {
    const [document] = await db.as('owner', 'SELECT id FROM brain.document LIMIT 1');
    const passage = `INSERT INTO brain.passage (document_id, position, title, body) VALUES ('${document?.id}', 99, 'x', 'x')`;
    await expect(db.dryRun('brain_review', passage)).rejects.toThrow('violates row-level security policy');
    expect(await reached('DELETE FROM brain.passage WHERE document_id IS NOT NULL')).toBe(0);
  });

  it('what is out of use has a date, and only that can have been replaced', async () => {
    const id = await approved();
    await expect(set(id, `status = 'superseded'`)).rejects.toThrow('superseded_fact_has_date');
    await expect(set(id, 'superseded_at = now()')).rejects.toThrow('superseded_fact_has_date');
    await expect(set(id, 'replaced_by = id')).rejects.toThrow('only_superseded_is_replaced');
  });

  it.each([
    ['infinity', `'infinity'`],
    ['the infinite past', `'-infinity'`],
    ['more than a month', `now() + interval '32 days'`],
  ])('a proposal cannot last until %s', async (_, date) => {
    const source = `(SELECT id FROM brain.source LIMIT 1)`;
    const attempt = db.dryRun(
      'brain_mcp',
      `INSERT INTO brain.fact (title, body, basis, source_id, expires_at) VALUES ('x', 'x', 'stated', ${source}, ${date})`,
    );
    await expect(attempt).rejects.toThrow('proposal_expires_in_a_month');
  });

  it('a source cannot have an infinite date', async () => {
    const source = `INSERT INTO brain.source (kind, title, dated) VALUES ('conversation', 'x', 'infinity')`;
    await expect(db.dryRun('brain_mcp', source)).rejects.toThrow('source_has_real_date');
  });
});

describe('approving', () => {
  it('replaces the fact that has the key, in one step', async () => {
    const old = await approved();
    const id = await propose();
    expect(await holders('teste', id)).toEqual([old]);
    expect(await approve(review, await seen(id), fields(), [])).toBe('key_taken');
    expect(await statuses(old, id)).toEqual(['approved', 'proposed']);
    expect(await approve(review, await seen(id), fields(), [await seen(old)])).toBe('done');
    expect(await statuses(old, id)).toEqual(['superseded', 'approved']);
    expect(await getFact(review, old)).toMatchObject({ replaced: true });
  });

  it('replaces also a fact whose period ended, which would collide too', async () => {
    const old = await approved();
    await set(old, `valid_from = '2020-01-01', valid_to = '2021-01-01'`);
    const id = await propose();
    expect(await approve(review, await seen(id), fields(), [])).toBe('key_taken');
    expect(await holders('teste', id)).toEqual([old]);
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
    expect(await approve(review, await seen(id), fields(), now)).toBe('changed');
    expect(await statuses(first, second, id)).toEqual(['approved', 'approved', 'proposed']);

    await set(id, `expires_at = now() + interval '1 day'`);
    expect(await approve(review, await seen(id), fields(), now)).toBe('done');
    expect(await statuses(first, second, id)).toEqual(['superseded', 'superseded', 'approved']);
  });

  it('cannot be used on something that is not a proposal', async () => {
    const id = await approved();
    expect(await approve(review, await seen(id), fields('outra'), [])).toBe('changed');
    expect(await reject(review, [await seen(id)])).toEqual([]);
    const old = await seen(id);
    expect(await retire(review, old)).toBe('done');
    expect(await retire(review, old)).toBe('changed');
  });
});

describe('undoing', () => {
  const PROPOSED = {
    status: 'proposed',
    key: 'teste',
    kind: 'decision',
    title: 'Teste teste',
    body: 'Um texto fictício.',
  };

  it.each([
    ['an approval with changes', approved],
    ['a rejection', rejected],
  ])('%s brings the proposal back as it was, with nothing to be found by', async (_, start) => {
    const id = await start();
    expect(await undo(review, [await seen(id)])).toEqual({ outcome: 'done', restored: [] });
    expect(await getFact(review, id)).toMatchObject({ ...PROPOSED, approved_on: null, days_left: 30 });
    const left = `SELECT (SELECT count(*)::int FROM brain.passage WHERE fact_id = '${id}') AS passages,
                         (SELECT count(*)::int FROM brain.decision WHERE fact_id = '${id}') AS decisions`;
    expect(await db.as('owner', left)).toEqual([{ passages: 0, decisions: 0 }]);
    // And it can be decided again.
    expect(await approve(review, await seen(id), fields(), [])).toBe('done');
  });

  it('a replacement puts the old facts back in use', async () => {
    const old = await approved();
    const id = await propose();
    await approve(review, await seen(id), fields(), [await seen(old)]);
    expect(await undo(review, [await seen(id)])).toEqual({ outcome: 'done', restored: [old] });
    expect(await statuses(old, id)).toEqual(['approved', 'proposed']);
    expect(await getFact(review, old)).toMatchObject({ superseded_on: null, replaced: false });
    const passages = `SELECT count(*)::int AS count FROM brain.passage WHERE fact_id = '${old}'`;
    expect(await db.as('owner', passages)).toEqual([{ count: 1 }]);
  });

  it('puts back only what was replaced last, also when the fact had left and returned', async () => {
    const first = await approved();
    const second = await propose();
    await approve(review, await seen(second), fields(), [await seen(first)]);
    const third = await propose();
    await approve(review, await seen(third), fields(), [await seen(second)]);
    await restore(review, await seen(second), [await seen(third)]);
    expect(await undo(review, [await seen(second)])).toEqual({ outcome: 'done', restored: [third] });
    expect(await statuses(first, second, third)).toEqual(['superseded', 'proposed', 'approved']);

    // Approved again under another name, it replaces nothing, so there is nothing to put back.
    expect(await approve(review, await seen(second), fields('teste_b'), [])).toBe('done');
    const { decisions } = await readRecent(review, null);
    expect(decisions.find(({ id }) => id === second)).toMatchObject({ replaced: 0, can_undo: true });
    expect(await undo(review, [await seen(second)])).toEqual({ outcome: 'done', restored: [] });
    expect(await statuses(first, second, third)).toEqual(['superseded', 'proposed', 'approved']);
  });

  it('puts back all that were replaced together', async () => {
    const [first, second] = [await approved(), await propose()];
    await set(first, `valid_to = '2021-01-01'`);
    await set(second, `status = 'approved', approved_at = now(), valid_from = '2021-01-01'`);
    const id = await propose();
    await approve(review, await seen(id), fields(), [await seen(first), await seen(second)]);
    const { outcome, restored } = await undo(review, [await seen(id)]);
    expect([outcome, restored.sort()]).toEqual(['done', [first, second].sort()]);
  });

  it('knows whether all of them wait, and not only one', async () => {
    const [first, second] = [await propose('teste_a'), await propose('teste_b')];
    const both = [await seen(first), await seen(second)];
    expect(await areWaiting(review, both)).toBe(true);
    await reject(review, [await seen(second)]);
    expect(await areWaiting(review, both)).toBe(false);
    await set(first, 'expires_at = now()');
    expect(await areWaiting(review, both.slice(0, 1))).toBe(false);
  });

  it('does nothing when another fact has the key of the old one by now', async () => {
    const old = await approved();
    const id = await propose();
    await approve(review, await seen(id), fields(), [await seen(old)]);
    await set(id, `key = 'teste_b'`);
    const other = await approved();
    expect(await undo(review, [await seen(id)])).toEqual({ outcome: 'key_taken', restored: [] });
    expect(await statuses(old, id, other)).toEqual(['superseded', 'approved', 'approved']);
  });

  it('does nothing when one of several is not as the owner saw it', async () => {
    const [first, second] = [await propose('teste_a'), await propose('teste_b')];
    await reject(review, [await seen(first), await seen(second)]);
    const both = [await seen(first), await seen(second)];
    await set(second, `title = 'Mudou'`);
    expect(await undo(review, both)).toEqual({ outcome: 'changed', restored: [] });
    expect(await statuses(first, second)).toEqual(['rejected', 'rejected']);
    expect((await undo(review, [await seen(first), await seen(second)])).outcome).toBe('done');
    expect(await statuses(first, second)).toEqual(['proposed', 'proposed']);
  });

  it('works once, and not on what went out of use', async () => {
    const id = await rejected();
    const before = await seen(id);
    expect((await undo(review, [before])).outcome).toBe('done');
    expect((await undo(review, [before])).outcome).toBe('changed');
    expect((await undo(review, [await seen(id)])).outcome).toBe('changed');
    expect((await undo(review, [await seen(await superseded('teste_b'))])).outcome).toBe('changed');
    expect((await undo(review, [])).outcome).toBe('changed');
  });
});

it('puts a fact back in use, in the place of the one that has its key', async () => {
  const old = await approved();
  const id = await propose();
  await approve(review, await seen(id), fields(), [await seen(old)]);
  expect(await restore(review, await seen(old), [])).toBe('key_taken');
  expect(await restore(review, await seen(old), [await seen(id)])).toBe('done');
  expect(await statuses(old, id)).toEqual(['approved', 'superseded']);
  expect(await getFact(review, old)).toMatchObject({ title: 'Outro', superseded_on: null, replaced: false });
  expect(await restore(review, await seen(old), [])).toBe('changed');
});

it('clears what expired with its conversation, and leaves one that is still evidence', async () => {
  const [expired, evidence, pending, decided] = [
    await propose(),
    await propose(),
    await propose(),
    await approved('teste_b'),
  ];
  await db.as(
    'owner',
    `INSERT INTO brain.evidence SELECT (SELECT id FROM brain.fact WHERE key = 'forno_principal'), source_id, 'supports'
     FROM brain.fact WHERE id = '${evidence}'`,
  );
  await db.as('owner', `DELETE FROM brain.decision WHERE decided_at < now() - interval '1 day'`);
  await set(expired, 'expires_at = now()');
  await set(evidence, 'expires_at = now()');
  expect(await clearExpired(review)).toEqual({ facts: 2, sources: 1, decisions: 0 });
  expect(await statuses(expired, evidence, pending)).toEqual([undefined, undefined, 'proposed']);
  // What was proposed goes away when it cannot be brought back. The fact stays.
  await age(decided, '1 day');
  expect(await clearExpired(review)).toEqual({ facts: 0, sources: 0, decisions: 1 });
  expect(await statuses(decided)).toEqual(['approved']);
  await db.as(
    'owner',
    `DELETE FROM brain.evidence USING brain.source WHERE source.id = source_id AND source.title = 'conversa (test)'`,
  );
});

// The owner copies these commands into the SQL editor to make something disappear for good.
describe('the guide for deleting a fact', () => {
  const guide = readFileSync(join(import.meta.dirname, '../../docs/backup.pt-BR.md'), 'utf8');
  const [find = '', remove = ''] = [
    ...(guide.split('\n## Apagar um fato já')[1] ?? '').matchAll(/```sql\n(.*?)```/gs),
  ].map(([, sql]) => sql ?? '');
  const found = async (word: string) =>
    (await db.as('owner', find.replaceAll('palavra', word))).map(({ id }) => id);

  it('finds a word wherever the page may have left it, and leaves nothing behind', async () => {
    const proposal = {
      title: 'Poda da glicínia',
      text: 'É no dia 10. O cofre abre com zimbro.',
      key: 'poda_anual',
    };
    const cut = { key: 'poda_anual', kind: 'decision', title: 'Poda da glicínia', body: 'É no dia 10.' };
    const { id } = await proposeMemory(
      queryAs('brain_mcp'),
      { ...proposal, quote: 'guarda na pérgola' },
      'test',
    );
    await approve(review, await seen(id), cut, []);
    // In the text that was cut, in the quote, in the title, in the text and in the key.
    for (const word of ['zimbro', 'PÉRGOLA', 'glicínia', 'é no dia 10', 'poda_anual'])
      expect(await found(word), word).toEqual([id]);
    expect(await found('nada disso')).toEqual([]);

    const statements = remove
      .replaceAll("'ID'", `'${id}'`)
      .split(';')
      .map((statement) => statement.trim())
      .filter((statement) => statement && !['BEGIN', 'COMMIT'].includes(statement));
    expect(statements).toHaveLength(3);
    await db.as('owner', ...statements);
    expect(await found('zimbro')).toEqual([]);
    const left = `SELECT (SELECT count(*)::int FROM brain.decision WHERE body LIKE '%zimbro%') AS decisions,
                         (SELECT count(*)::int FROM brain.source WHERE excerpt LIKE '%pérgola%') AS sources`;
    expect(await db.as('owner', left)).toEqual([{ decisions: 0, sources: 0 }]);
  });
});

it('reads the queue with the oldest first, what is in use about each subject, and the last decision', async () => {
  const since = new Date(Date.now() - 60_000);
  const old = await approved('teste_a');
  const similar = await approved('teste_a_2');
  const [first, second, third] = [
    await propose('teste_a'),
    await propose('teste_b'),
    await propose('teste_c'),
  ];
  await reject(review, [await seen(second), await seen(third)]);
  const queue = await readQueue(review, since, second);
  const mine = queue.proposals.filter(({ source }) => source === 'conversa (test)');
  expect(mine.map(({ id }) => id)).toEqual([first]);
  expect(mine[0]?.related).toMatchObject([
    { id: old, key: 'teste_a', body: 'Um texto revisto.' },
    { id: similar, key: 'teste_a_2', body: null },
  ]);
  expect(queue).toMatchObject({ sitting: 4, approvals: 2, recent: 4 });
  expect(queue.done.map(({ id, can_undo }) => [id, can_undo]).sort()).toEqual(
    [second, third].sort().map((id) => [id, true]),
  );
  expect(await readQueue(review, new Date(Date.now() + 60_000), null)).toMatchObject({
    sitting: 0,
    done: [],
  });
});
