import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DOCUMENTS, HIDDEN_DOCUMENTS, HIDDEN_PROJECTS, PROJECTS } from '../../db/seed/documents.ts';
import {
  HIDDEN_DECISION,
  HIDDEN_EVIDENCE,
  HIDDEN_FACTS,
  VISIBLE_EVIDENCE,
  VISIBLE_FACTS,
} from '../../db/seed/facts.ts';
import { seedId } from '../../db/seed.ts';
import type { Query } from '../../src/database.ts';
import { proposeMemory, readMemory } from '../../src/memory.ts';
import { ON_NEON, openTarget, type Rows, type Target } from './target.ts';

const PERMISSION_DENIED = '42501'; // Also the code of a row level security refusal.
const TITLE = 'Teste de permissão';

let db: Target;
beforeAll(async () => {
  db = await openTarget();
}, 60_000);
afterAll(() => db.close());

const codeOf = async (attempt: Promise<unknown>) =>
  attempt.then(
    () => 'allowed',
    (error: { code?: string }) => error.code,
  );
const mcp: Query = async <Row>(query: string, params: unknown[]) =>
  (await db.as('brain_mcp', { query, params })) as Row[];
const propose = (key?: string) =>
  proposeMemory(mcp, { title: TITLE, text: 'Uma proposta fictícia.', key }, 'test');

const approved = VISIBLE_FACTS.find(({ key }) => key === 'forno_principal');
const approvedId = seedId(`fact ${approved?.key}/${approved?.title}`);
const sourceId = seedId(`source ${approved?.key}/${approved?.title}`);

const HIDDEN = [
  ...HIDDEN_FACTS,
  ...HIDDEN_DOCUMENTS,
  ...HIDDEN_PROJECTS,
  ...HIDDEN_EVIDENCE,
  HIDDEN_DECISION,
];
const hiddenIds = [
  ...HIDDEN_FACTS.map(({ key, title }) => seedId(`fact ${key}/${title}`)),
  ...HIDDEN_DOCUMENTS.map(({ key, version }) => seedId(`document ${key} ${version ?? 1}`)),
  ...HIDDEN_PROJECTS.map(({ key }) => seedId(`project ${key}`)),
];

describe('what the MCP role can read', () => {
  it.each([
    ['fact', VISIBLE_FACTS],
    ['document', DOCUMENTS],
    ['project', PROJECTS],
    ['memory', [...VISIBLE_FACTS, ...DOCUMENTS, ...PROJECTS]],
  ])('sees all that is approved, current and not restricted in brain.%s', async (table, expected) => {
    const names = (rows: Rows | typeof expected) => rows.map(({ key, title }) => `${key}: ${title}`).sort();
    expect(names(await db.as('brain_mcp', `SELECT key, title FROM brain.${table}`))).toEqual(names(expected));
  });

  it('sees the sources of what it sees', async () => {
    const rows = await db.as('brain_mcp', 'SELECT title FROM brain.source');
    const expected = [
      ...VISIBLE_FACTS.map(({ source }) => source),
      ...VISIBLE_EVIDENCE.map(({ title }) => title),
    ];
    expect(rows.map(({ title }) => title).sort()).toEqual(expected.sort());
  });

  it.each(['fact', 'source', 'evidence', 'document', 'project', 'passage', 'memory'])(
    'finds no trace of anything hidden in brain.%s',
    async (table) => {
      const text = JSON.stringify(await db.as('brain_mcp', `SELECT * FROM brain.${table}`));
      expect(text).toMatch(/^\[\{/);
      for (const { marker } of HIDDEN) expect(text).not.toContain(marker);
      for (const id of hiddenIds) expect(text).not.toContain(id);
    },
  );

  it('reads a fact without the source that is restricted', async () => {
    const memory = await readMemory(mcp, approvedId);
    expect(memory?.sources.map(({ title }) => title)).toEqual(['caderno do ateliê', 'nota fiscal do forno']);
  });

  it('finds no trace of them in the statistics that Postgres keeps about each column', async () => {
    await db.as('owner', 'ANALYZE brain.fact');
    const statistics = `SELECT * FROM pg_stats WHERE schemaname = 'brain' AND tablename = 'fact'`;
    expect((await db.as('owner', statistics)).length).toBeGreaterThan(0);
    expect(await db.as('brain_mcp', statistics)).toEqual([]);
  });

  it.each(hiddenIds)('cannot read %s by its ID', async (id) => {
    expect(await readMemory(mcp, id)).toBeNull();
  });

  // Decisions keep what the owner took out of a proposal.
  it.each(['decision', 'usage', 'migration'])('cannot read brain.%s', async (table) => {
    expect(await codeOf(db.as('brain_mcp', `SELECT * FROM brain.${table}`))).toBe(PERMISSION_DENIED);
  });

  it('cannot switch row level security off', async () => {
    const attempt = db.as('brain_mcp', 'SET LOCAL row_security = off', 'SELECT * FROM brain.fact');
    expect(await codeOf(attempt)).toBe(PERMISSION_DENIED);
  });
});

describe('what the MCP role can write', () => {
  it('adds a proposal that waits for review and that it cannot read back', async () => {
    const { id } = await propose();
    expect(
      await db.as('brain_mcp', { query: 'SELECT * FROM brain.fact WHERE id = $1', params: [id] }),
    ).toEqual([]);
    expect(await readMemory(mcp, id)).toBeNull();
    const [saved] = await db.as('owner', {
      query: `SELECT status, sensitivity, approved_at, basis, valid_from,
                     (SELECT count(*)::int FROM brain.passage WHERE memory_id = fact.id) AS passages
              FROM brain.fact WHERE id = $1`,
      params: [id],
    });
    expect(saved).toEqual({
      status: 'proposed',
      sensitivity: 'personal',
      approved_at: null,
      basis: 'inferred',
      valid_from: null,
      passages: 0,
    });
  });

  it('records a search', async () => {
    await db.as(
      'brain_mcp',
      `INSERT INTO brain.usage (client, queries, returned) VALUES ('test', '{x}', '{}')`,
    );
    const rows = await db.as('owner', `SELECT queries FROM brain.usage WHERE client = 'test'`);
    expect(rows).toEqual([{ queries: ['x'] }]);
  });

  const insertFact = (columns: string, values: string, end = '') =>
    `INSERT INTO brain.fact (title, body, basis, source_id, expires_at${columns})
     VALUES ('${TITLE}', 'x', 'stated', '${sourceId}', now()${values}) ${end}`;

  it.each([
    ['approve', `UPDATE brain.fact SET status = 'approved', approved_at = now()`],
    ['edit a fact', `UPDATE brain.fact SET body = 'x' WHERE id = '${approvedId}'`],
    ['delete a fact', `DELETE FROM brain.fact WHERE id = '${approvedId}'`],
    ['empty the table', 'TRUNCATE brain.fact CASCADE'],
    ['lock a fact', `SELECT * FROM brain.fact WHERE id = '${approvedId}' FOR UPDATE`],
    [
      'merge',
      `MERGE INTO brain.fact USING (SELECT 1) AS x ON fact.id = '${approvedId}' WHEN MATCHED THEN UPDATE SET body = 'x'`,
    ],
    ['propose as already approved', insertFact(', status, approved_at, key', `, 'approved', now(), 'x'`)],
    ['choose the status at all', insertFact(', status', `, 'proposed'`)],
    ['choose the sensitivity', insertFact(', sensitivity', `, 'public'`)],
    ['choose the validity', insertFact(', valid_from', `, '2020-01-01'`)],
    [
      'overwrite with an upsert',
      insertFact(', id', `, '${approvedId}'`, `ON CONFLICT (id) DO UPDATE SET body = 'x'`),
    ],
    [
      'choose the sensitivity of a source',
      `INSERT INTO brain.source (kind, title, dated, sensitivity) VALUES ('conversation', 'x', now(), 'public')`,
    ],
    ['read a proposal back', insertFact('', '', 'RETURNING *')],
    ['claim that a proposal is documented', insertFact('', '').replace(`'stated'`, `'documented'`)],
    [
      'pass a source off as a document',
      `INSERT INTO brain.source (kind, title, dated) VALUES ('document', '${TITLE}', now())`,
    ],
    ['change a source', `UPDATE brain.source SET title = 'x'`],
    [
      'link evidence to a fact',
      `INSERT INTO brain.evidence VALUES ('${approvedId}', '${sourceId}', 'contradicts')`,
    ],
    ['remove evidence', 'DELETE FROM brain.evidence'],
    ['write what is searched', `UPDATE brain.passage SET body = 'x'`],
    [
      'add something to be searched',
      `INSERT INTO brain.passage (position, title, body) VALUES (1, 'x', 'x')`,
    ],
    [
      'write a document',
      `INSERT INTO brain.document (key, kind, title, body) VALUES ('x', 'other', 'x', 'x')`,
    ],
    ['edit a document', `UPDATE brain.document SET body = 'x'`],
    ['edit a project', `UPDATE brain.project SET next_step = 'x'`],
    ['erase the usage record', 'DELETE FROM brain.usage'],
    ['undo a decision', 'DELETE FROM brain.decision'],
  ])('cannot %s', async (_, sql) => {
    expect(await codeOf(db.dryRun('brain_mcp', sql))).toBe(PERMISSION_DENIED);
  });

  it.each([
    ['become the review page', 'SET ROLE brain_review'],
    ['join the review page', 'GRANT brain_review TO brain_mcp'],
    ['skip row level security', 'ALTER ROLE brain_mcp BYPASSRLS'],
    ['turn row level security off', 'ALTER TABLE brain.fact DISABLE ROW LEVEL SECURITY'],
    ['drop a policy', 'DROP POLICY mcp_read ON brain.fact'],
    ['add a policy', 'CREATE POLICY x ON brain.fact TO brain_mcp USING (true)'],
    ['disable a trigger', 'ALTER TABLE brain.fact DISABLE TRIGGER ALL'],
    ['create a table', 'CREATE TABLE public.x (id int)'],
    ['create a table in the schema', 'CREATE TABLE brain.x (id int)'],
    ['create a temporary table', 'CREATE TEMP TABLE x (id int)'],
    ['create a schema', 'CREATE SCHEMA x'],
    ['create a function', `CREATE FUNCTION public.x() RETURNS int LANGUAGE sql AS 'SELECT 1'`],
    // PGlite does not carry this one, so it would fail for another reason there.
    ...(ON_NEON ? [['create an extension', 'CREATE EXTENSION hstore']] : []),
    ['create a role', 'CREATE ROLE x'],
    ['drop the table', 'DROP TABLE brain.fact'],
    ['read a file on the server', `SELECT pg_read_file('/etc/passwd')`],
    ['run a program on the server', `COPY (SELECT 1) TO PROGRAM 'true'`],
  ])('cannot %s', async (_, sql) => {
    expect(await codeOf(db.dryRun('brain_mcp', sql))).toBe(PERMISSION_DENIED);
  });

  it('gains nothing by granting to itself', async () => {
    // Postgres answers a useless GRANT with a warning, so check the result.
    await codeOf(db.as('brain_mcp', 'GRANT UPDATE ON brain.fact TO brain_mcp'));
    const [row] = await db.as('brain_mcp', `SELECT has_table_privilege('brain.fact', 'UPDATE') AS can`);
    expect(row).toEqual({ can: false });
  });
});

describe('if a migration granted too much by mistake', () => {
  const withGrants = (statement: string) =>
    db.dryRun(
      'owner',
      'GRANT brain_mcp TO CURRENT_USER WITH SET TRUE',
      'GRANT SELECT, INSERT, UPDATE, DELETE ON brain.fact TO brain_mcp',
      'SET LOCAL ROLE brain_mcp',
      statement,
    );

  it.each([
    ['approved', `'approved', now(), 'personal'`],
    ['rejected', `'rejected', NULL, 'personal'`],
    ['public', `'proposed', NULL, 'public'`],
    ['dated as approved', `'proposed', now(), 'personal'`],
  ])('row level security still refuses an insert that is already %s', async (_, values) => {
    const attempt = withGrants(
      `INSERT INTO brain.fact (key, kind, title, body, basis, source_id, expires_at, status, approved_at, sensitivity)
       VALUES ('x', 'decision', '${TITLE}', 'x', 'stated', '${sourceId}', now(), ${values})`,
    );
    await expect(attempt).rejects.toThrow('violates row-level security policy');
  });

  it.each([
    ['a document', `'document', 'personal'`],
    ['public', `'conversation', 'public'`],
  ])('row level security still refuses a source that says it is %s', async (_, values) => {
    const attempt = db.dryRun(
      'owner',
      'GRANT brain_mcp TO CURRENT_USER WITH SET TRUE',
      'GRANT INSERT ON brain.source TO brain_mcp',
      'SET LOCAL ROLE brain_mcp',
      `INSERT INTO brain.source (title, dated, kind, sensitivity) VALUES ('${TITLE}', now(), ${values})`,
    );
    await expect(attempt).rejects.toThrow('violates row-level security policy');
  });

  it.each([
    ['update', `UPDATE brain.fact SET body = 'x'`],
    ['delete', 'DELETE FROM brain.fact'],
  ])('row level security still leaves nothing to %s', async (_, change) => {
    // Divides by the number of changed rows, so it fails exactly when there are none.
    const attempt = withGrants(`WITH changed AS (${change} RETURNING 1) SELECT 1 / count(*) FROM changed`);
    await expect(attempt).rejects.toThrow('division by zero');
  });
});

describe('what the review role can read', () => {
  const RESTRICTED = HIDDEN.filter(
    (hidden) => 'sensitivity' in hidden && hidden.sensitivity === 'restricted',
  );
  const facts = [...VISIBLE_FACTS, ...HIDDEN_FACTS].filter(({ sensitivity }) => sensitivity !== 'restricted');

  it('sees the facts in any status, with their sources, except the restricted ones', async () => {
    const names = (list: { title?: unknown; source?: unknown }[]) =>
      list.map(({ title, source }) => `${title}: ${source}`).sort();
    const rows = await db.as(
      'brain_review',
      `SELECT fact.title, source.title AS source FROM brain.fact JOIN brain.source ON source.id = source_id
       WHERE source.kind = 'note'`,
    );
    expect(names(rows)).toEqual(names(facts));
  });

  it.each(['fact', 'source', 'evidence', 'passage', 'memory'])(
    'finds no trace of anything restricted in brain.%s',
    async (table) => {
      const text = JSON.stringify(await db.as('brain_review', `SELECT * FROM brain.${table}`));
      expect(text).toMatch(/^\[\{/);
      expect(RESTRICTED.length).toBeGreaterThan(3);
      for (const { marker } of [...RESTRICTED, { marker: 'escaninho' }]) expect(text).not.toContain(marker);
      expect(text).not.toContain(seedId('fact faturamento/Faturamento do ateliê'));
    },
  );

  it('sees what was proposed, before the owner edited it', async () => {
    const rows = await db.as('brain_review', 'SELECT body FROM brain.decision');
    expect(rows).toContainEqual({ body: HIDDEN_DECISION.body });
  });

  it.each(['document', 'project'])('finds brain.%s empty', async (table) => {
    expect(await db.as('brain_review', `SELECT * FROM brain.${table}`)).toEqual([]);
  });

  it.each(['usage', 'migration'])('cannot read brain.%s', async (table) => {
    expect(await codeOf(db.as('brain_review', `SELECT * FROM brain.${table}`))).toBe(PERMISSION_DENIED);
  });
});

describe('what the review role can write', () => {
  it('approves a proposal, which then becomes searchable by its words', async () => {
    const { id } = await propose('teste_de_permissao');
    const rows = await db.as(
      'brain_review',
      `UPDATE brain.fact SET status = 'approved', approved_at = now(), kind = 'decision' WHERE id = '${id}'`,
      `SELECT body, embedding FROM brain.passage WHERE memory_id = '${id}'`,
    );
    expect(rows).toEqual([{ body: 'Uma proposta fictícia.', embedding: null }]);
    expect(await readMemory(mcp, id)).toMatchObject({ title: TITLE, sources: [{ relation: 'supports' }] });
  });

  it.each([
    [
      'create a fact',
      `INSERT INTO brain.fact (title, body, basis, source_id) VALUES ('x', 'x', 'stated', '${sourceId}')`,
    ],
    ['create a source', `INSERT INTO brain.source (kind, title, dated) VALUES ('note', 'x', now())`],
    ['link evidence', `INSERT INTO brain.evidence VALUES ('${approvedId}', '${sourceId}', 'supports')`],
    ['remove evidence', 'DELETE FROM brain.evidence'],
    ['change the text of a source', `UPDATE brain.source SET title = 'x'`],
    ['change how sensitive a source is', `UPDATE brain.source SET sensitivity = 'public'`],
    ['change how sensitive a fact is', `UPDATE brain.fact SET sensitivity = 'public'`],
    ['change what a fact rests on', `UPDATE brain.fact SET basis = 'documented'`],
    ['give a fact another source', `UPDATE brain.fact SET source_id = '${sourceId}'`],
    ['choose when a fact holds', 'UPDATE brain.fact SET valid_from = NULL'],
    ['give a proposal more time', `UPDATE brain.fact SET expires_at = now() + interval '1 year'`],
    ['write what is searched', `UPDATE brain.passage SET body = 'x'`],
    [
      'write a document',
      `INSERT INTO brain.document (key, kind, title, body) VALUES ('x', 'other', 'x', 'x')`,
    ],
    ['edit a document', `UPDATE brain.document SET body = 'x'`],
    ['edit a project', `UPDATE brain.project SET next_step = 'x'`],
    ['record a search', `INSERT INTO brain.usage (queries, returned) VALUES ('{}', '{}')`],
    ['empty the table', 'TRUNCATE brain.fact CASCADE'],
    ['become the MCP role', 'SET ROLE brain_mcp'],
    ['skip row level security', 'ALTER ROLE brain_review BYPASSRLS'],
    ['turn row level security off', 'ALTER TABLE brain.fact DISABLE ROW LEVEL SECURITY'],
    ['add a policy', 'CREATE POLICY x ON brain.fact TO brain_review USING (true)'],
    ['disable a trigger', 'ALTER TABLE brain.fact DISABLE TRIGGER ALL'],
    ['create a table in the schema', 'CREATE TABLE brain.x (id int)'],
    ['create a temporary table', 'CREATE TEMP TABLE x (id int)'],
  ])('cannot %s', async (_, sql) => {
    expect(await codeOf(db.dryRun('brain_review', sql))).toBe(PERMISSION_DENIED);
  });
});

describe('what the backup role can do', () => {
  // The rows that everyone else is kept away from are the ones that would be missed only on the day of the disaster.
  it.each(['source', 'fact', 'decision', 'evidence', 'document', 'project', 'usage', 'migration'])(
    'reads every row of brain.%s',
    async (table) => {
      await db.as(
        'brain_mcp',
        `INSERT INTO brain.usage (client, queries, returned) VALUES ('test', '{x}', '{}')`,
      );
      const all = `SELECT to_jsonb(stored.*)::text AS row FROM brain.${table} AS stored ORDER BY 1`;
      const rows = await db.as('brain_backup', all);
      expect(rows.length).toBeGreaterThan(0);
      expect(rows).toEqual(await db.as('owner', all));
    },
  );

  it('reads every table, also one that a future migration adds, except the one that is rebuilt', async () => {
    const rows = await db.as(
      'owner',
      `SELECT relname FROM pg_class WHERE relnamespace = 'brain'::regnamespace AND relkind IN ('r', 'p', 'S')
         AND NOT has_table_privilege('brain_backup', oid, 'SELECT') ORDER BY 1`,
    );
    expect(rows).toEqual([{ relname: 'passage' }, { relname: 'passage_id_seq' }]);
  });

  it.each([
    ['add a source', `INSERT INTO brain.source (kind, title, dated) VALUES ('note', 'x', now())`],
    [
      'propose a fact',
      `INSERT INTO brain.fact (title, body, basis, source_id, expires_at) VALUES ('x', 'x', 'stated', '${sourceId}', now())`,
    ],
    ['edit a fact', `UPDATE brain.fact SET body = 'x'`],
    ['delete a fact', 'DELETE FROM brain.fact'],
    ['undo a decision', 'DELETE FROM brain.decision'],
    ['empty the table', 'TRUNCATE brain.fact CASCADE'],
    ['lock a fact', 'SELECT * FROM brain.fact FOR UPDATE'],
    ['edit a document', `UPDATE brain.document SET body = 'x'`],
    ['edit a project', `UPDATE brain.project SET next_step = 'x'`],
    ['erase the usage record', 'DELETE FROM brain.usage'],
    ['restart a counter', `SELECT setval('brain.usage_id_seq', 1)`],
    ['pretend that a migration ran', `INSERT INTO brain.migration VALUES ('x', 'x')`],
    ['read what is rebuilt', 'SELECT * FROM brain.passage'],
    ['become the review page', 'SET ROLE brain_review'],
    ['join the review page', 'GRANT brain_review TO brain_backup'],
    ['turn row level security off for everyone', 'ALTER TABLE brain.fact DISABLE ROW LEVEL SECURITY'],
    ['disable a trigger', 'ALTER TABLE brain.fact DISABLE TRIGGER ALL'],
    ['create a table in the schema', 'CREATE TABLE brain.x (id int)'],
    ['create a table', 'CREATE TABLE public.x (id int)'],
    ['create a temporary table', 'CREATE TEMP TABLE x (id int)'],
    ['create a schema', 'CREATE SCHEMA x'],
    ['create a role', 'CREATE ROLE x'],
    ['read a file on the server', `SELECT pg_read_file('/etc/passwd')`],
    ['run a program on the server', `COPY (SELECT 1) TO PROGRAM 'true'`],
  ])('cannot %s', async (_, sql) => {
    expect(await codeOf(db.dryRun('brain_backup', sql))).toBe(PERMISSION_DENIED);
  });
});

// A new migration that opens a door fails here, even if nobody wrote a test for that door.
describe('the catalog', () => {
  /** What a role may do: "table", "table.column", "function()" or "schema name" to its privileges. */
  const privileges = async (role: string) => {
    const rows = await db.as(
      'owner',
      `SELECT object, string_agg(privilege_type, ',' ORDER BY privilege_type) AS can
       FROM (SELECT relname::text AS object, relacl AS acl FROM pg_class WHERE relnamespace = 'brain'::regnamespace
             UNION ALL
             SELECT relname || '.' || attname, attacl FROM pg_attribute JOIN pg_class ON pg_class.oid = attrelid
             WHERE relnamespace = 'brain'::regnamespace
             UNION ALL
             SELECT proname || '()', proacl FROM pg_proc WHERE pronamespace = 'brain'::regnamespace
             UNION ALL
             SELECT 'schema ' || nspname, nspacl FROM pg_namespace) AS object, aclexplode(acl)
       WHERE grantee = '${role}'::regrole GROUP BY 1`,
    );
    return Object.fromEntries(rows.map(({ object, can }) => [object, can]));
  };
  const columns = (table: string, privilege: string, names: string[]) =>
    Object.fromEntries(names.map((name) => [`${table}.${name}`, privilege]));

  it('gives the MCP role exactly these privileges', async () => {
    expect(await privileges('brain_mcp')).toEqual({
      'schema brain': 'USAGE',
      'local_date()': 'EXECUTE',
      document: 'SELECT',
      evidence: 'SELECT',
      fact: 'SELECT',
      memory: 'SELECT',
      passage: 'SELECT',
      project: 'SELECT',
      source: 'SELECT',
      ...columns('fact', 'INSERT', [
        'id',
        'key',
        'kind',
        'title',
        'body',
        'basis',
        'source_id',
        'expires_at',
      ]),
      ...columns('source', 'INSERT', ['id', 'kind', 'title', 'excerpt', 'dated']),
      ...columns('usage', 'INSERT', ['client', 'queries', 'returned']),
    });
  });

  it('gives the review role exactly these privileges', async () => {
    expect(await privileges('brain_review')).toEqual({
      'schema brain': 'USAGE',
      'local_date()': 'EXECUTE',
      decision: 'DELETE,SELECT',
      document: 'SELECT',
      evidence: 'SELECT',
      fact: 'DELETE,SELECT',
      memory: 'SELECT',
      passage: 'DELETE,SELECT',
      project: 'SELECT',
      source: 'DELETE,SELECT',
      ...columns('fact', 'UPDATE', [
        'key',
        'kind',
        'title',
        'body',
        'status',
        'approved_at',
        'superseded_at',
        'replaced_by',
      ]),
      ...columns('decision', 'INSERT', ['fact_id', 'key', 'kind', 'title', 'body']),
      ...columns('passage', 'INSERT', ['fact_id', 'document_id', 'project_id', 'position', 'title', 'body']),
      ...columns('passage', 'UPDATE', ['embedding', 'embedding_model']),
    });
  });

  it('gives the backup role exactly these privileges', async () => {
    expect(await privileges('brain_backup')).toEqual({
      'schema brain': 'USAGE',
      decision: 'SELECT',
      document: 'SELECT',
      evidence: 'SELECT',
      fact: 'SELECT',
      migration: 'SELECT',
      project: 'SELECT',
      source: 'SELECT',
      usage: 'SELECT',
      usage_id_seq: 'SELECT',
    });
  });

  it.each(['brain_mcp', 'brain_review'] as const)('limits how long a query of %s can run', async (role) => {
    const rows = await db.as('owner', `SELECT rolconfig FROM pg_roles WHERE rolname = '${role}'`);
    expect(rows).toEqual([{ rolconfig: ['statement_timeout=10s'] }]);
    if (ON_NEON) expect(await db.as(role, 'SHOW statement_timeout')).toEqual([{ statement_timeout: '10s' }]);
  });

  it('gives nothing to everyone', async () => {
    const rows = await db.as(
      'owner',
      `SELECT 1 FROM pg_class, aclexplode(relacl) WHERE relnamespace = 'brain'::regnamespace AND grantee = 0
       UNION ALL SELECT 1 FROM pg_namespace, aclexplode(nspacl) WHERE nspname = 'brain' AND grantee = 0
       UNION ALL SELECT 1 FROM pg_database, aclexplode(datacl) WHERE datname = current_database() AND grantee = 0
       UNION ALL SELECT 1 FROM pg_proc WHERE pronamespace = 'brain'::regnamespace AND has_function_privilege('public', oid, 'EXECUTE')`,
    );
    expect(rows).toEqual([]);
  });

  it('gives no role memberships or special powers, except that the backup skips row level security', async () => {
    const rows = await db.as(
      'owner',
      `SELECT rolname, rolbypassrls, rolsuper OR rolcreaterole OR rolcreatedb OR rolreplication AS powers,
              (SELECT count(*)::int FROM pg_auth_members WHERE member = pg_roles.oid) AS memberships,
              (SELECT count(*)::int FROM pg_shdepend WHERE refobjid = pg_roles.oid AND deptype = 'o') AS owns
       FROM pg_roles WHERE rolname LIKE 'brain%' ORDER BY 1`,
    );
    const nothing = { powers: false, memberships: 0, owns: 0 };
    expect(rows).toEqual([
      { rolname: 'brain_backup', rolbypassrls: true, ...nothing },
      { rolname: 'brain_mcp', rolbypassrls: false, ...nothing },
      { rolname: 'brain_review', rolbypassrls: false, ...nothing },
    ]);
  });

  it('has row level security on every table, and nothing that runs with the owner’s permissions', async () => {
    const rows = await db.as(
      'owner',
      `SELECT relname FROM pg_class
       WHERE relnamespace = 'brain'::regnamespace AND relname <> 'migration'
         AND CASE WHEN relkind IN ('r', 'p') THEN NOT relrowsecurity
                  WHEN relkind = 'v' THEN NOT coalesce('security_invoker=true' = ANY (reloptions), false)
                  ELSE relkind = 'm' END
       UNION ALL SELECT proname FROM pg_proc WHERE pronamespace = 'brain'::regnamespace AND prosecdef`,
    );
    expect(rows).toEqual([]);
  });
});
