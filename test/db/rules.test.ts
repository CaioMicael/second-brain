import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { HOLDOUT, QUESTIONS } from '../../db/eval/questions.ts';
import { openTarget, type Target } from './target.ts';

let db: Target;
beforeAll(async () => {
  db = await openTarget();
}, 60_000);
afterAll(() => db.close());

const SOURCE = '00000000-0000-4000-8000-000000000001';
const OTHER_SOURCE = '00000000-0000-4000-8000-000000000002';
const FACT = '00000000-0000-4000-8000-00000000010';
const ACT_AS_MCP = ['GRANT brain_mcp TO CURRENT_USER WITH SET TRUE', 'SET LOCAL ROLE brain_mcp'];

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
    const retire = `UPDATE brain.fact SET status = 'superseded', superseded_at = now() WHERE id = '${FACT}1'`;
    await run(fact(1), retire, fact(2));
  });

  it('refuses to approve a fact without a key, and a period that ends before it starts', async () => {
    await expect(run(fact(1, { key: null }))).rejects.toThrow('approved_fact_is_complete');
    await expect(run(fact(1, { from: '2026-02-01', to: '2026-01-01' }))).rejects.toThrow('check constraint');
  });

  it('accepts a key that is a name, and refuses one with room for a sentence', async () => {
    const names = ['um_dois_tres_quatro_cinco', 'a'.repeat(40), `${'a'.repeat(32)}_b_c_d_e`];
    for (const key of names) await run(fact(1, { status: 'proposed', key }));
    const others = [
      'um_dois_tres_quatro_cinco_seis',
      'a'.repeat(41),
      'Forno',
      'forno principal',
      'forno_',
      'chão',
      '',
    ];
    for (const key of others)
      await expect(run(fact(1, { status: 'proposed', key })), key).rejects.toThrow('key_is_a_short_name');
  });

  it('refuses a second approved version of a document', async () => {
    const version = `INSERT INTO brain.document (key, version, kind, title, body, status, approved_at)
                     VALUES ('perfil', 9, 'profile', 'x', 'x', 'approved', now())`;
    await expect(run(version)).rejects.toThrow('one_approved_document_per_key');
  });
});

describe('the source of a restricted fact', () => {
  const secret = fact(1);
  const visible = fact(2, { key: 'outro' });
  const restrict = `UPDATE brain.fact SET sensitivity = 'restricted' WHERE id = '${FACT}1'`;
  const release = `UPDATE brain.fact SET sensitivity = 'personal' WHERE id = '${FACT}1'`;
  const lower = `UPDATE brain.source SET sensitivity = 'personal' WHERE id = '${SOURCE}'`;
  /** What the MCP role sees of the visible fact, which has the same source: the title of the source, or null. */
  const seen = (...statements: string[]) =>
    run(...statements, ...ACT_AS_MCP, `SELECT source FROM brain.memory WHERE id = '${FACT}2'`);

  it('does not come out through another fact', async () => {
    expect(await seen(secret, visible)).toEqual([{ source: 'teste' }]);
    expect(await seen(secret, visible, restrict)).toEqual([{ source: null }]);
    expect(await seen(secret, restrict, visible)).toEqual([{ source: null }]);
    const born = secret
      .replace('approved_at,', 'sensitivity, approved_at,')
      .replace(`'approved',`, `'approved', 'restricted',`);
    expect(await seen(born, visible)).toEqual([{ source: null }]);
  });

  it('nor when it is only evidence of the restricted one', async () => {
    const elsewhere = [
      `INSERT INTO brain.source (id, kind, title, dated) VALUES ('${OTHER_SOURCE}', 'note', 'outra', now())`,
      secret.replace(SOURCE, OTHER_SOURCE),
    ];
    const link = `INSERT INTO brain.evidence VALUES ('${FACT}1', '${SOURCE}', 'supports')`;
    expect(await seen(...elsewhere, visible, link)).toEqual([{ source: 'teste' }]);
    expect(await seen(...elsewhere, visible, link, restrict)).toEqual([{ source: null }]);
    expect(await seen(...elsewhere, visible, restrict, link)).toEqual([{ source: null }]);
  });

  it('can only be opened up again after the fact is', async () => {
    expect(await seen(secret, visible, restrict, lower)).toEqual([{ source: null }]);
    expect(await seen(secret, visible, restrict, release)).toEqual([{ source: null }]);
    expect(await seen(secret, visible, restrict, release, lower)).toEqual([{ source: 'teste' }]);
  });
});

describe('dates', () => {
  it('are those of the owner, not of the server', async () => {
    const [row] = await run(
      `SELECT brain.local_date('2026-12-24 21:30-03')::text AS evening, brain.local_date('2026-12-25 00:00-03')::text AS midnight`,
    );
    expect(row).toEqual({ evening: '2026-12-24', midnight: '2026-12-25' });
  });

  // These two are 26 hours apart, so at any moment one of them is on another day than Brazil.
  it.each(['Pacific/Kiritimati', 'Etc/GMT+12'])(
    'start and end a fact at the right midnight, from %s',
    async (zone) => {
      const from = (n: number, start: string, end: string) => [
        fact(n, { key: `teste_${n}` }),
        `UPDATE brain.fact SET valid_from = ${start}, valid_to = ${end} WHERE id = '${FACT}${n}'`,
      ];
      const rows = await run(
        `SET LOCAL timezone = '${zone}'`,
        ...from(1, 'brain.local_date()', 'NULL'),
        ...from(2, 'brain.local_date() + 1', 'NULL'),
        ...from(3, 'NULL', 'brain.local_date()'),
        ...from(4, 'NULL', 'brain.local_date() + 1'),
        ...ACT_AS_MCP,
        `SELECT key FROM brain.fact WHERE key LIKE 'teste%' ORDER BY key`,
      );
      expect(rows).toEqual([{ key: 'teste_1' }, { key: 'teste_4' }]);
    },
  );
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

  it('follow the changes of a project', async () => {
    const [row] = await db.dryRun(
      'owner',
      `UPDATE brain.project SET next_step = 'Um passo novo.' WHERE key = 'loja_online'`,
      `SELECT passage.body, embedding FROM brain.passage JOIN brain.project ON project.id = project_id WHERE key = 'loja_online'`,
    );
    expect(row).toEqual({ body: expect.stringContaining('Próximo passo: Um passo novo.'), embedding: null });
  });

  it('split a document at its headings', async () => {
    const rows = await db.as(
      'owner',
      `SELECT split_part(body, E'\\n', 1) AS first_line FROM brain.passage
       WHERE document_id = (SELECT id FROM brain.document WHERE key = 'voz_clientes' AND version = 1) ORDER BY position`,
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
