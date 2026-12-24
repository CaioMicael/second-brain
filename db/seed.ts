// Loads the fictional data, or takes it out with `-- --remove`. Safe to run again: the IDs come from the content.
import { createHash } from 'node:crypto';
import { type Database, withOwner } from './connect.ts';
import { DOCUMENTS, HIDDEN_DOCUMENTS, HIDDEN_PROJECTS, PROJECTS } from './seed/documents.ts';
import {
  HIDDEN_DECISION,
  HIDDEN_EVIDENCE,
  HIDDEN_FACTS,
  VISIBLE_EVIDENCE,
  VISIBLE_FACTS,
} from './seed/facts.ts';

/** What the tests call themselves when they search and propose. */
export const TEST_CLIENTS = ['test', 'client.example'];

/** The same name always gives the same UUID, so running the seed twice does not duplicate anything. */
export function seedId(name: string): string {
  const hex = createHash('sha256').update(`second-brain seed: ${name}`).digest('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-8${hex.slice(13, 16)}-8${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

const factId = ({ key, title }: { key: string; title: string }) => seedId(`fact ${key}/${title}`);
const facts = [...VISIBLE_FACTS, ...HIDDEN_FACTS].map((fact) => ({
  ...fact,
  id: factId(fact),
  source_id: seedId(`source ${fact.key}/${fact.title}`),
  replaced_by: fact.replaced && idOf(fact.key),
}));
/** The visible fact with this key, or the hidden one if there is no other. */
function idOf(key: string): string | undefined {
  const fact = [...VISIBLE_FACTS, ...HIDDEN_FACTS].find((candidate) => candidate.key === key);
  return fact && factId(fact);
}
const documents = [...DOCUMENTS, ...HIDDEN_DOCUMENTS].map((document) => ({
  ...document,
  id: seedId(`document ${document.key} ${document.version ?? 1}`),
}));
const projects = [...PROJECTS, ...HIDDEN_PROJECTS].map((project) => ({
  ...project,
  id: seedId(`project ${project.key}`),
}));
const evidence = [...VISIBLE_EVIDENCE, ...HIDDEN_EVIDENCE].map((source) => ({
  ...source,
  id: seedId(`source ${source.title}`),
  fact_id: idOf(source.fact),
}));
const sources = [
  ...facts.map(({ source_id, source, dated }) => ({ id: source_id, title: source, dated })),
  ...evidence,
];
const seedIds = [...facts, ...documents, ...projects, ...sources].map(({ id }) => id);

const COUNT_OTHERS = `
  SELECT count(*)::int AS others
  FROM (SELECT id FROM brain.fact UNION ALL SELECT id FROM brain.document
        UNION ALL SELECT id FROM brain.project UNION ALL SELECT id FROM brain.source) AS stored
  WHERE id <> ALL ($1::uuid[])`;

async function inTransaction(database: Database, work: () => Promise<unknown>): Promise<void> {
  await database.exec('BEGIN');
  try {
    await work();
    await database.exec('COMMIT');
  } catch (error) {
    await database.exec('ROLLBACK');
    throw error;
  }
}

/** Refuses a database that holds anything else, so that invented facts never mix with real ones. */
export async function seed(database: Database): Promise<void> {
  // Each insert receives its rows as one JSON value, so there is no SQL to build by hand.
  const insert = (sql: string, rows: unknown[]) => database.query(sql, [JSON.stringify(rows)]);
  await inTransaction(database, async () => {
    const { rows } = await database.query<{ others: number }>(COUNT_OTHERS, [seedIds]);
    if (rows[0]?.others !== 0) {
      throw new Error(
        `This database has ${rows[0]?.others} rows that are not part of the fictional data. Nothing was loaded. If the tests left them, \`-- --remove\` clears them.`,
      );
    }
    await insert(
      `INSERT INTO brain.source (id, kind, title, excerpt, dated, sensitivity)
       SELECT id, 'note', title, excerpt, dated, coalesce(sensitivity, 'personal')
       FROM jsonb_to_recordset($1::jsonb) AS x (id uuid, title text, excerpt text, dated date, sensitivity text)
       ON CONFLICT DO NOTHING`,
      sources,
    );
    await insert(
      `INSERT INTO brain.fact (id, key, kind, title, body, basis, sensitivity, status, valid_from, valid_to,
                               source_id, expires_at, approved_at, superseded_at, replaced_by)
       SELECT id, key, kind, title, body, coalesce(basis, 'stated'), coalesce(sensitivity, 'personal'),
              coalesce(status, 'approved'), valid_from, valid_to, source_id,
              CASE status WHEN 'proposed' THEN now() + interval '30 days' END,
              CASE WHEN coalesce(status, 'approved') IN ('approved', 'superseded') THEN now() END,
              CASE status WHEN 'superseded' THEN now() END, replaced_by
       FROM jsonb_to_recordset($1::jsonb) AS x (id uuid, key text, kind text, title text, body text, basis text,
         sensitivity text, status text, valid_from date, valid_to date, source_id uuid, replaced_by uuid)
       -- Otherwise the proposal among them would expire in a database that is a month old.
       ON CONFLICT (id) DO UPDATE SET expires_at = excluded.expires_at, created_at = excluded.created_at`,
      facts,
    );
    await insert(
      `INSERT INTO brain.decision (fact_id, title, body, decided_at)
       SELECT fact_id, title, body, now() - interval '2 days'
       FROM jsonb_to_recordset($1::jsonb) AS x (fact_id uuid, title text, body text)
       ON CONFLICT DO NOTHING`,
      [{ ...HIDDEN_DECISION, fact_id: idOf(HIDDEN_DECISION.fact) }],
    );
    await insert(
      `INSERT INTO brain.evidence (fact_id, source_id, relation)
       SELECT fact_id, id, relation FROM jsonb_to_recordset($1::jsonb) AS x (fact_id uuid, id uuid, relation text)
       ON CONFLICT DO NOTHING`,
      evidence,
    );
    await insert(
      `INSERT INTO brain.document (id, key, version, kind, title, body, sensitivity, status, approved_at)
       SELECT id, key, coalesce(version, 1), kind, title, body, coalesce(sensitivity, 'personal'),
              coalesce(status, 'approved'),
              CASE WHEN coalesce(status, 'approved') IN ('approved', 'superseded') THEN now() END
       FROM jsonb_to_recordset($1::jsonb) AS x (id uuid, key text, version int, kind text, title text, body text,
         sensitivity text, status text)
       ON CONFLICT (id) DO NOTHING`,
      documents,
    );
    await insert(
      `INSERT INTO brain.project (id, key, title, state, goal, next_step, last_progress, updated_on, sensitivity)
       SELECT id, key, title, state, goal, next_step, last_progress, updated_on, coalesce(sensitivity, 'personal')
       FROM jsonb_to_recordset($1::jsonb) AS x (id uuid, key text, title text, state text, goal text,
         next_step text, last_progress text, updated_on date, sensitivity text)
       ON CONFLICT (id) DO NOTHING`,
      projects,
    );
  });
}

/** Deletes the proposals and searches that the tests left behind. */
export async function removeTestRows(database: Database): Promise<void> {
  const titles = TEST_CLIENTS.map((client) => `conversa (${client})`);
  await database.query(
    'DELETE FROM brain.fact USING brain.source WHERE source.id = source_id AND source.title = ANY ($1::text[])',
    [titles],
  );
  await database.query('DELETE FROM brain.source WHERE title = ANY ($1::text[])', [titles]);
  await database.query('DELETE FROM brain.usage WHERE client = ANY ($1::text[])', [TEST_CLIENTS]);
}

/** Deletes what `seed` and the tests created, and the searches that found it. Returns how many other rows stay. */
export async function removeSeed(database: Database): Promise<number> {
  await inTransaction(database, async () => {
    await removeTestRows(database);
    await database.query('DELETE FROM brain.usage WHERE returned && $1::uuid[]', [seedIds]);
    // Sources last: the facts point to them.
    for (const table of ['fact', 'document', 'project', 'source']) {
      await database.query(`DELETE FROM brain.${table} WHERE id = ANY ($1::uuid[])`, [seedIds]);
    }
  });
  const { rows } = await database.query<{ others: number }>(COUNT_OTHERS, [seedIds]);
  return rows[0]?.others ?? 0;
}

if (import.meta.main) {
  if (process.argv.includes('--remove')) {
    const others = await withOwner(removeSeed);
    console.log(`Fictional data removed. Rows from other origins that stay: ${others}`);
  } else {
    await withOwner(seed);
    console.log('Fictional data loaded');
  }
}
