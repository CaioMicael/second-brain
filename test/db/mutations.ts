// Checks the tests themselves: removes one protection of the database at a time, on PGlite, and expects some
// test to fail. A mutation that "survives" is a protection nobody would miss. Takes about 15 minutes.
//   npm run test:mutations              all of them
//   npm run test:mutations -- policy    only those with this word in the name
import { rmSync } from 'node:fs';
import { join } from 'node:path';
import { createVitest, type TestSpecification, type Vitest } from 'vitest/node';
import { readMigrations } from '../../db/migrate.ts';
import { openTestDatabase, saveSnapshot } from '../support/database.ts';

const ROLES = ['brain_mcp', 'brain_review', 'brain_backup'];
const TABLE_PRIVILEGES = ['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER'];

const CURRENT = 'daterange(valid_from, valid_to) @> brain.local_date()';
const LINKED = 'id IN (SELECT source_id FROM brain.fact) OR id IN (SELECT source_id FROM brain.evidence)';
const IN_USE = `status IN ('approved', 'superseded')`;
const SAME_WORDS =
  '(fact.key, fact.kind, fact.title, fact.body) IS NOT DISTINCT FROM (decision.key, decision.kind, decision.title, decision.body)';

/** As the last migration that has it left it. */
const CHECK_CHANGE = readMigrations()
  .map(
    ({ sql }) =>
      /CREATE(?: OR REPLACE)? FUNCTION brain\.check_change[\s\S]*?LANGUAGE[\s\S]*?\nEND;\n[^\n]*;/.exec(
        sql,
      )?.[0],
  )
  .findLast(Boolean);
/** The function that says what may happen to a fact, with a piece of it changed. */
function inCheckChange(piece: string, other = ''): string {
  if (!CHECK_CHANGE?.includes(piece)) throw new Error(`brain.check_change() does not have: ${piece}`);
  return CHECK_CHANGE.replace('CREATE FUNCTION', 'CREATE OR REPLACE FUNCTION').replace(piece, () => other);
}
/** Lets one more change through, next to one that is allowed. */
const alsoAllow = (allowed: string, change: string) => inCheckChange(allowed, `${allowed}, ${change}`);

/** One condition less in each policy, and the protections that are neither a policy nor a privilege. */
const WRITTEN: [name: string, sql: string][] = [
  ...(
    [
      ['fact status', 'fact USING', `sensitivity <> 'restricted' AND ${CURRENT}`],
      ['fact sensitivity', 'fact USING', `status = 'approved' AND ${CURRENT}`],
      ['fact validity', 'fact USING', `status = 'approved' AND sensitivity <> 'restricted'`],
      ['document status', 'document USING', `sensitivity <> 'restricted'`],
      ['document sensitivity', 'document USING', `status = 'approved'`],
      ['source sensitivity', 'source USING', LINKED],
      ['source link', 'source USING', `sensitivity <> 'restricted'`],
      [
        'source link to a fact',
        'source USING',
        `sensitivity <> 'restricted' AND id IN (SELECT source_id FROM brain.evidence)`,
      ],
      [
        'source link to evidence',
        'source USING',
        `sensitivity <> 'restricted' AND id IN (SELECT source_id FROM brain.fact)`,
      ],
    ] as const
  ).map(([name, target, rule]): [string, string] => [
    `policy condition: read, ${name}`,
    `ALTER POLICY mcp_read ON brain.${target} (${rule})`,
  ]),
  ...(
    [
      ['source kind', 'source', `sensitivity = 'personal'`],
      ['source sensitivity', 'source', `kind = 'conversation'`],
      [
        'fact status',
        'fact',
        `approved_at IS NULL AND sensitivity = 'personal' AND basis IN ('stated', 'inferred')`,
      ],
      [
        'fact approval date',
        'fact',
        `status = 'proposed' AND sensitivity = 'personal' AND basis IN ('stated', 'inferred')`,
      ],
      [
        'fact sensitivity',
        'fact',
        `status = 'proposed' AND approved_at IS NULL AND basis IN ('stated', 'inferred')`,
      ],
      ['fact basis', 'fact', `status = 'proposed' AND approved_at IS NULL AND sensitivity = 'personal'`],
    ] as const
  ).map(([name, table, rule]): [string, string] => [
    `policy condition: propose, ${name}`,
    `ALTER POLICY mcp_propose ON brain.${table} WITH CHECK (${rule})`,
  ]),
  ...(
    [
      ['decide, sensitivity', 'review_decide ON brain.fact', `${IN_USE} OR expires_at > clock_timestamp()`],
      ['decide, expired', 'review_decide ON brain.fact', `sensitivity <> 'restricted'`],
      [
        'decide, expired while a transaction was open',
        'review_decide ON brain.fact',
        `sensitivity <> 'restricted' AND (${IN_USE} OR expires_at > now())`,
      ],
      ['clear, status', 'review_clear ON brain.fact', 'expires_at <= now()'],
      ['clear, not expired', 'review_clear ON brain.fact', `status IN ('proposed', 'rejected')`],
    ] as const
  ).map(([name, policy, rule]): [string, string] => [
    `policy condition: review, ${name}`,
    `ALTER POLICY ${policy} USING (${rule})`,
  ]),
  ...(
    [
      ['still waiting', SAME_WORDS],
      ['same words', `status = 'proposed'`],
    ] as const
  ).map(([name, rule]): [string, string] => [
    `policy condition: what was proposed, ${name}`,
    `ALTER POLICY review_decide ON brain.decision
     WITH CHECK (EXISTS (SELECT FROM brain.fact WHERE id = fact_id AND ${rule}))`,
  ]),
  ['change: undone after a day', inCheckChange(` AND decided_at > clock_timestamp() - interval '1 day'`)],
  [
    'change: undone after a day, in a transaction that stayed open',
    inCheckChange('clock_timestamp()', 'now()'),
  ],
  [
    'change: undone after a correction',
    inCheckChange(
      `THEN
      DELETE FROM brain.decision WHERE fact_id = OLD.id;`,
      'THEN NULL;',
    ),
  ],
  ['change: undone without a decision', inCheckChange('IF NOT FOUND THEN', 'IF false THEN')],
  ['change: undone, and still found', inCheckChange('DELETE FROM brain.passage WHERE fact_id = OLD.id;')],
  ['change: undone, and still with a date', inCheckChange('NEW.approved_at := NULL;')],
  ['change: approved to rejected', alsoAllow(`'proposed to rejected'`, `'approved to rejected'`)],
  ['change: rejected to approved', alsoAllow(`'superseded to approved'`, `'rejected to approved'`)],
  ['change: out of use to proposed', alsoAllow(`'rejected to proposed'`, `'superseded to proposed'`)],
  ['change: out of use to rejected', alsoAllow(`'superseded to approved'`, `'superseded to rejected'`)],
  ['change: proposal edited', alsoAllow(`'superseded to approved'`, `'proposed to proposed'`)],
  ['change: rejected edited', alsoAllow(`'superseded to approved'`, `'rejected to rejected'`)],
  ['change: out of use edited', alsoAllow(`'superseded to approved'`, `'superseded to superseded'`)],
  ['view: runs as its owner', 'ALTER VIEW brain.memory SET (security_invoker = false)'],
  ['function: refresh_passages as its owner', 'ALTER FUNCTION brain.refresh_passages SECURITY DEFINER'],
  ['function: restrict_sources as its owner', 'ALTER FUNCTION brain.restrict_sources SECURITY DEFINER'],
  ['function: open to everyone', 'GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA brain TO PUBLIC'],
  [
    'function: server date',
    'CREATE OR REPLACE FUNCTION brain.local_date(moment timestamptz DEFAULT now()) RETURNS date LANGUAGE sql STABLE RETURN moment::date',
  ],
  [
    'policy condition: server date',
    `ALTER POLICY mcp_read ON brain.fact USING (status = 'approved' AND sensitivity <> 'restricted' AND daterange(valid_from, valid_to) @> current_date)`,
  ],
  ['database: temporary tables', 'GRANT TEMP ON DATABASE postgres TO PUBLIC'],
  ['schema: open to everyone', 'GRANT USAGE ON SCHEMA brain TO PUBLIC'],
  ['schema: create in brain', 'GRANT CREATE ON SCHEMA brain TO brain_mcp'],
  ['schema: create in public', 'GRANT CREATE ON SCHEMA public TO brain_mcp'],
  ...['brain_mcp', 'brain_review'].flatMap((role): [string, string][] => [
    [`role: ${role} has no time limit`, `ALTER ROLE ${role} RESET statement_timeout`],
    [`role: ${role} skips row level security`, `ALTER ROLE ${role} BYPASSRLS`],
  ]),
  ...ROLES.map((role): [string, string] => [`role: ${role} creates roles`, `ALTER ROLE ${role} CREATEROLE`]),
  ['role: brain_backup sees what the policies let through', 'ALTER ROLE brain_backup NOBYPASSRLS'],
  ['role: joins the review role', 'GRANT brain_review TO brain_mcp'],
  ['role: joins the MCP role', 'GRANT brain_mcp TO brain_review'],
  ['role: the backup joins the review role', 'GRANT brain_review TO brain_backup'],
  [
    'table: added without telling the backup',
    'CREATE TABLE brain.extra (id int); ALTER TABLE brain.extra ENABLE ROW LEVEL SECURITY',
  ],
  ['constraint: one approved fact', 'ALTER TABLE brain.fact DROP CONSTRAINT one_approved_fact_per_key'],
  [
    'constraint: approved fact is complete',
    'ALTER TABLE brain.fact DROP CONSTRAINT approved_fact_is_complete',
  ],
  [
    'constraint: superseded fact has a date',
    'ALTER TABLE brain.fact DROP CONSTRAINT superseded_fact_has_date',
  ],
  ...[
    'fact.only_superseded_is_replaced',
    'fact.proposal_expires_in_a_month',
    'source.source_has_real_date',
  ].map((name): [string, string] => {
    const [table, constraint] = name.split('.');
    return [`constraint: ${constraint}`, `ALTER TABLE brain.${table} DROP CONSTRAINT ${constraint}`];
  }),
  ...(
    [
      ['number of words', `key ~ '^[a-z0-9]+(_[a-z0-9]+)*$' AND length(key) <= 40`],
      ['length', `key ~ '^[a-z0-9]+(_[a-z0-9]+){0,4}$'`],
      ['characters', `key ~ '^[^_]+(_[^_]+){0,4}$' AND length(key) <= 40`],
    ] as const
  ).map(([name, rule]): [string, string] => [
    `constraint: key, ${name}`,
    `ALTER TABLE brain.fact DROP CONSTRAINT key_is_a_short_name, ADD CONSTRAINT key_is_a_short_name CHECK (${rule})`,
  ]),
  ['constraint: one approved document', 'DROP INDEX brain.one_approved_document_per_key'],
];

/** What the catalog knows, so that a new table, policy or trigger is covered without touching this file. */
async function fromCatalog(): Promise<[string, string][]> {
  const database = await openTestDatabase();
  const list = async <Row>(sql: string) => (await database.query<Row>(sql)).rows;
  const tables = await list<{ name: string }>(
    `SELECT relname AS name FROM pg_class WHERE relnamespace = 'brain'::regnamespace AND relkind IN ('r', 'v') ORDER BY 1`,
  );
  const policies = await list<{ name: string; on: string; reads: boolean; writes: boolean }>(
    `SELECT policyname AS name, tablename AS on,
            coalesce(qual, 'true') <> 'true' AS reads, coalesce(with_check, 'true') <> 'true' AS writes
     FROM pg_policies WHERE schemaname = 'brain' ORDER BY 1, 2`,
  );
  const triggers = await list<{ name: string; on: string }>(
    `SELECT tgname AS name, relname AS on FROM pg_trigger JOIN pg_class ON pg_class.oid = tgrelid
     WHERE NOT tgisinternal AND relnamespace = 'brain'::regnamespace ORDER BY 1, 2`,
  );
  const granted = await list<{ object: string; can: string; role: string }>(
    `SELECT relname || coalesce(' (' || attname || ')', '') AS object, privilege_type AS can, grantee::regrole::text AS role
     FROM (SELECT relname, NULL AS attname, relacl AS acl FROM pg_class WHERE relnamespace = 'brain'::regnamespace
           UNION ALL
           SELECT relname, attname, attacl FROM pg_attribute JOIN pg_class ON pg_class.oid = attrelid
           WHERE relnamespace = 'brain'::regnamespace) AS object, aclexplode(acl)
     WHERE grantee::regrole::text LIKE 'brain%' ORDER BY 3, 1, 2`,
  );
  await database.close();

  const has = new Set(granted.map(({ object, can, role }) => `${role} ${can} ${object}`));
  return [
    ...policies.flatMap(({ name, on, reads, writes }): [string, string][] => {
      const alter = `ALTER POLICY ${name} ON brain.${on}`;
      const opened: [string, string][] = [];
      if (reads) opened.push([`policy opened: ${name} on ${on}, which rows`, `${alter} USING (true)`]);
      if (writes) opened.push([`policy opened: ${name} on ${on}, new rows`, `${alter} WITH CHECK (true)`]);
      // One that already allows everything can only be dropped, which takes access away instead of adding it.
      if (opened.length > 0) return opened;
      return [[`policy dropped: ${name} on ${on}`, `DROP POLICY ${name} ON brain.${on}`]];
    }),
    ...tables
      .filter(({ name }) => !['memory', 'migration'].includes(name))
      .map(({ name }): [string, string] => [
        `row level security off: ${name}`,
        `ALTER TABLE brain.${name} DISABLE ROW LEVEL SECURITY`,
      ]),
    ...triggers.map(({ name, on }): [string, string] => [
      `trigger dropped: ${name} on ${on}`,
      `DROP TRIGGER ${name} ON brain.${on}`,
    ]),
    ...granted.map(({ object, can, role }): [string, string] => {
      const [table, column = ''] = object.split(' ');
      return [
        `privilege revoked: ${role} ${can} ${object}`,
        `REVOKE ${can} ${column} ON brain.${table} FROM ${role}`,
      ];
    }),
    ...ROLES.flatMap((role) =>
      tables.flatMap(({ name }) =>
        TABLE_PRIVILEGES.filter((can) => !has.has(`${role} ${can} ${name}`)).map((can): [string, string] => [
          `privilege granted: ${role} ${can} ${name}`,
          `GRANT ${can} ON brain.${name} TO ${role}`,
        ]),
      ),
    ),
  ];
}

/**
 * Runs the database tests until one fails. Returns its name, or null when all of them pass. One Vitest serves all the
 * runs, and each run starts a new process, which reads the variables below.
 */
async function firstFailure(
  vitest: Vitest,
  files: TestSpecification[],
  mutation: string,
): Promise<string | null> {
  process.env.TEST_MUTATION = mutation;
  const { testModules } = await vitest.runTestSpecifications(files);
  for (const module of testModules)
    for (const test of module.children.allTests('failed')) return test.fullName;
  // Nothing ran: the mutation itself is wrong, which must not count as a test noticing it.
  const broken = testModules.find((module) => module.state() !== 'passed' && module.state() !== 'skipped');
  if (broken) throw new Error(`Could not run with "${mutation}": ${broken.errors()[0]?.message}`);
  return null;
}

const word = process.argv[2] ?? '';
const mutations = [...WRITTEN, ...(await fromCatalog())].filter(([name]) => name.includes(word));
const snapshot = join(import.meta.dirname, '../../dist/mutations.tar');
await saveSnapshot(snapshot);
process.env.TEST_SNAPSHOT = snapshot;
const vitest = await createVitest('test', { project: ['database'], watch: false, bail: 1, reporters: [{}] });
try {
  const files = (await vitest.globTestSpecifications()).filter(
    ({ moduleId }) => !moduleId.endsWith('scripts.test.ts'),
  );
  if ((await firstFailure(vitest, files, 'SELECT 1')) !== null) {
    throw new Error('The tests must pass before anything is removed');
  }
  const survivors: string[] = [];
  for (const [name, sql] of mutations) {
    const test = await firstFailure(vitest, files, sql);
    if (test === null) survivors.push(name);
    console.log(`${test === null ? 'SURVIVED' : 'noticed '}  ${name}${test === null ? '' : `  <-  ${test}`}`);
  }
  console.log(`${mutations.length - survivors.length} of ${mutations.length} mutations noticed`);
  // Vitest says that it went wrong whenever a test fails, and here that is what should happen.
  process.exitCode = survivors.length > 0 ? 1 : 0;
} finally {
  await vitest.close();
  rmSync(snapshot);
}
