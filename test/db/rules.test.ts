import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { HOLDOUT, QUESTIONS } from '../../db/eval/questions.ts';
import { openTarget, type Target } from './target.ts';

let db: Target;
beforeAll(async () => {
  db = await openTarget();
}, 60_000);
afterAll(() => db.close());

const SOURCE = '00000000-0000-4000-8000-000000000001';
const FACT = '00000000-0000-4000-8000-00000000000';

interface Options {
  status?: string;
  key?: string | null;
  from?: string | null;
  to?: string | null;
}
const text = (value: string | null) => (value === null ? 'NULL' : `'${value}'`);
const fact = (n: number, { status = 'approved', key = 'teste', from = null, to = null }: Options = {}) =>
  `INSERT INTO brain.fact (id, key, kind, title, body, basis, source_id, status, approved_at, expires_at, valid_from, valid_to)
   VALUES ('${FACT}${n}', ${text(key)}, 'decision', 'Teste ${n}', 'Texto ${n}', 'stated', '${SOURCE}', '${status}',
           now(), now(), ${text(from)}, ${text(to)})`;

/** Runs as the owner, whom only the rules of the tables can stop, and undoes everything. */
const run = (...statements: string[]) =>
  db.dryRun(
    'owner',
    `INSERT INTO brain.source (id, kind, title, dated) VALUES ('${SOURCE}', 'note', 'teste', '2026-01-01')`,
    ...statements,
  );

describe('one approved and current fact per key', () => {
  it('refuses a second approved fact, whether inserted or approved later', async () => {
    await expect(run(fact(1), fact(2))).rejects.toThrow('one_approved_fact_per_key');
    const approve = `UPDATE brain.fact SET status = 'approved' WHERE id = '${FACT}2'`;
    await expect(run(fact(1), fact(2, { status: 'proposed' }), approve)).rejects.toThrow(
      'one_approved_fact_per_key',
    );
  });

  it('refuses periods that overlap, and accepts one that starts when the other ends', async () => {
    const old = fact(1, { from: '2024-01-01', to: '2026-02-01' });
    await expect(run(old, fact(2, { from: '2026-01-31' }))).rejects.toThrow('one_approved_fact_per_key');
    await run(old, fact(2, { from: '2026-02-01' }));
  });

  it('accepts any number of proposals for the same key, and a new value once the old one is superseded', async () => {
    await run(fact(1), fact(2, { status: 'proposed' }), fact(3, { status: 'proposed' }));
    await run(fact(1), `UPDATE brain.fact SET status = 'superseded' WHERE id = '${FACT}1'`, fact(2));
  });

  it('refuses to approve a fact without a key, and a period that ends before it starts', async () => {
    await expect(run(fact(1, { key: null }))).rejects.toThrow('approved_fact_is_complete');
    await expect(run(fact(1, { from: '2026-02-01', to: '2026-01-01' }))).rejects.toThrow('check constraint');
  });

  it('refuses a second approved version of a document', async () => {
    const version = `INSERT INTO brain.document (key, version, kind, title, body, status, approved_at)
                     VALUES ('perfil', 2, 'profile', 'x', 'x', 'approved', now())`;
    await expect(run(version)).rejects.toThrow('one_approved_document_per_key');
  });
});

describe('passages', () => {
  const passages = 'SELECT position, body, embedding FROM brain.passage WHERE memory_id';

  it('appear on approval and are rebuilt, without the old embedding, when the text changes', async () => {
    const embedding = `UPDATE brain.passage SET embedding_model = 'x', embedding = array_fill(0.1, ARRAY[1024])::vector
                       WHERE fact_id = '${FACT}1'`;
    const edit = `UPDATE brain.fact SET body = 'Outro texto' WHERE id = '${FACT}1'`;
    expect(await run(fact(1, { status: 'proposed' }), `${passages} = '${FACT}1'`)).toEqual([]);
    expect(await run(fact(1), embedding, edit, `${passages} = '${FACT}1'`)).toEqual([
      { position: 1, body: 'Outro texto', embedding: null },
    ]);
  });

  it('split a document at its headings', async () => {
    const rows = await db.as(
      'owner',
      `SELECT split_part(body, E'\\n', 1) AS first_line FROM brain.passage
       WHERE document_id = (SELECT id FROM brain.document WHERE key = 'voz_clientes') ORDER BY position`,
    );
    expect(rows.map(({ first_line }) => first_line)).toEqual([
      '## Tom',
      '## Ordem',
      '## Palavras a evitar',
      '## Assinatura',
    ]);
  });
});

it('keeps accents and stop words from getting in the way of a search', async () => {
  const lexemes = `tsvector_to_array(to_tsvector('brain.portuguese', $1)) AS words`;
  const words = async (value: string) => {
    const [row] = await db.as('owner', { query: `SELECT ${lexemes}`, params: [value] });
    return row?.words;
  };
  expect(await words('decisão')).toEqual(await words('decisao'));
  expect(await words('não é só até você')).toEqual([]);
});

// The evaluation means nothing if a "paraphrase" gives the answer away or an expected key does not exist.
describe('evaluation questions', () => {
  const questions = [...QUESTIONS, ...HOLDOUT];

  it('expect memories that exist', async () => {
    const rows = await db.as('brain_mcp', 'SELECT key FROM brain.memory');
    const keys = new Set(rows.map(({ key }) => key));
    expect(questions.flatMap(({ expected }) => expected).filter((key) => !keys.has(key))).toEqual([]);
  });

  it('share no word stem with the answer when they are paraphrases', async () => {
    const pairs = questions
      .filter(({ type }) => type === 'paraphrase')
      .map(({ id, text, expected }) => ({ id, text, key: expected[0] }));
    const shared = await db.as('brain_mcp', {
      query: `SELECT question.id, lexeme FROM jsonb_to_recordset($1::jsonb) AS question (id text, text text, key text)
              JOIN brain.memory USING (key) JOIN brain.passage ON memory_id = memory.id,
              unnest(tsvector_to_array(to_tsvector('brain.portuguese', question.text))) AS lexeme
              WHERE lexeme = ANY (tsvector_to_array(search))`,
      params: [JSON.stringify(pairs)],
    });
    // "caso" and "casa" happen to have the same stem. The question stays as it was when the set was frozen.
    expect(shared).toEqual([{ id: 'HP10', lexeme: 'cas' }]);
  });
});
