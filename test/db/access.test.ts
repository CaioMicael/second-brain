import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { HIDDEN_FACTS, VISIBLE_FACTS } from '../../db/seed/facts.ts';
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
afterAll(async () => {
  // On Neon the rows would stay for the next run.
  await db.as(
    'owner',
    `DELETE FROM brain.fact WHERE title = '${TITLE}'`,
    `DELETE FROM brain.source WHERE title = 'conversa (test)'`,
    `DELETE FROM brain.usage WHERE client = 'test'`,
  );
  await db.close();
});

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

describe('what the MCP role can read', () => {
  it('sees every approved and current fact, and nothing else', async () => {
    const rows = await db.as('brain_mcp', 'SELECT key, title FROM brain.fact');
    const names = (facts: Rows | typeof VISIBLE_FACTS) =>
      facts.map(({ key, title }) => `${key}: ${title}`).sort();
    expect(names(rows)).toEqual(names(VISIBLE_FACTS));
  });

  it.each(['fact', 'source', 'evidence', 'document', 'project', 'passage', 'memory'])(
    'finds no trace of hidden facts in brain.%s',
    async (table) => {
      const text = JSON.stringify(await db.as('brain_mcp', `SELECT * FROM brain.${table}`));
      expect(text).toMatch(/^\[\{/);
      for (const { marker } of HIDDEN_FACTS) expect(text).not.toContain(marker);
    },
  );

  it('finds no trace of them in the statistics that Postgres keeps about each column', async () => {
    await db.as('owner', 'ANALYZE brain.fact');
    const statistics = `SELECT * FROM pg_stats WHERE schemaname = 'brain' AND tablename = 'fact'`;
    expect((await db.as('owner', statistics)).length).toBeGreaterThan(0);
    expect(await db.as('brain_mcp', statistics)).toEqual([]);
  });

  it.each(HIDDEN_FACTS.map((fact) => [fact.marker, fact]))(
    'cannot read by ID the one about "%s"',
    async (_, fact) => {
      expect(await readMemory(mcp, seedId(`fact ${fact.key}/${fact.title}`))).toBeNull();
    },
  );

  it.each(['usage', 'migration'])('cannot read brain.%s', async (table) => {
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
    ['public', `'proposed', NULL, 'public'`],
  ])('row level security still refuses an insert that is already %s', async (_, values) => {
    const attempt = withGrants(
      `INSERT INTO brain.fact (key, kind, title, body, basis, source_id, expires_at, status, approved_at, sensitivity)
       VALUES ('x', 'decision', '${TITLE}', 'x', 'stated', '${sourceId}', now(), ${values})`,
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

describe('the review role', () => {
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
    ['change a source', `UPDATE brain.source SET title = 'x'`],
    ['delete a source', 'DELETE FROM brain.source'],
    ['delete a fact', 'DELETE FROM brain.fact'],
    ['rewrite the usage record', `UPDATE brain.usage SET queries = '{}'`],
  ])('cannot %s', async (_, sql) => {
    expect(await codeOf(db.dryRun('brain_review', sql))).toBe(PERMISSION_DENIED);
  });
});

// A new migration that opens a door fails here, even if nobody wrote a test for that door.
describe('the catalog', () => {
  it('gives the MCP role exactly these privileges', async () => {
    const rows = await db.as(
      'owner',
      `SELECT relname || coalesce('.' || attname, '') AS object, string_agg(privilege_type, ',' ORDER BY privilege_type) AS can
       FROM (SELECT relname, NULL AS attname, relacl AS acl FROM pg_class WHERE relnamespace = 'brain'::regnamespace
             UNION ALL
             SELECT relname, attname, attacl FROM pg_attribute JOIN pg_class ON pg_class.oid = attrelid
             WHERE relnamespace = 'brain'::regnamespace) AS object, aclexplode(acl)
       WHERE grantee = 'brain_mcp'::regrole GROUP BY 1 ORDER BY 1`,
    );
    const inserts = (table: string, columns: string[]) =>
      columns.map((column) => [`${table}.${column}`, 'INSERT']);
    expect(Object.fromEntries(rows.map(({ object, can }) => [object, can]))).toEqual(
      Object.fromEntries([
        ...['document', 'evidence', 'fact', 'memory', 'passage', 'project', 'source'].map((name) => [
          name,
          'SELECT',
        ]),
        ...inserts('fact', ['id', 'key', 'kind', 'title', 'body', 'basis', 'source_id', 'expires_at']),
        ...inserts('source', ['id', 'kind', 'title', 'excerpt', 'dated']),
        ...inserts('usage', ['client', 'queries', 'returned']),
      ]),
    );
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

  it('gives neither role special powers or memberships', async () => {
    const rows = await db.as(
      'owner',
      `SELECT rolname, rolsuper OR rolbypassrls OR rolcreaterole OR rolcreatedb OR rolreplication AS powers,
              (SELECT count(*)::int FROM pg_auth_members WHERE member = pg_roles.oid) AS memberships,
              (SELECT count(*)::int FROM pg_shdepend WHERE refobjid = pg_roles.oid AND deptype = 'o') AS owns
       FROM pg_roles WHERE rolname LIKE 'brain%' ORDER BY 1`,
    );
    expect(rows).toEqual([
      { rolname: 'brain_mcp', powers: false, memberships: 0, owns: 0 },
      { rolname: 'brain_review', powers: false, memberships: 0, owns: 0 },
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
