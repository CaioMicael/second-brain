// Loads the fictional data, or takes it out with `-- --remove`. Safe to run again: the IDs come from the content.
import { createHash } from 'node:crypto';
import { type Database, withOwner } from './connect.ts';
import { DOCUMENTS, PROJECTS } from './seed/documents.ts';
import { HIDDEN_FACTS, VISIBLE_FACTS } from './seed/facts.ts';

/** The same name always gives the same UUID, so running the seed twice does not duplicate anything. */
export function seedId(name: string): string {
  const hex = createHash('sha256').update(`second-brain seed: ${name}`).digest('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-8${hex.slice(13, 16)}-8${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

const facts = [...VISIBLE_FACTS, ...HIDDEN_FACTS].map((fact) => {
  const name = `${fact.key}/${fact.title}`;
  return { ...fact, id: seedId(`fact ${name}`), source_id: seedId(`source ${name}`) };
});
const documents = DOCUMENTS.map((document) => ({ ...document, id: seedId(`document ${document.key}`) }));
const projects = PROJECTS.map((project) => ({ ...project, id: seedId(`project ${project.key}`) }));

/** A second source for two facts: one agrees with it, the other does not. */
const extraSources = [
  { fact: 'forno_principal', relation: 'supports', title: 'nota fiscal do forno', dated: '2026-09-12' },
  {
    fact: 'prazo_das_encomendas',
    relation: 'contradicts',
    title: 'mensagem a um cliente',
    dated: '2026-09-02',
  },
].map((source) => ({
  ...source,
  id: seedId(`source ${source.title}`),
  fact_id: facts.find(({ key }) => key === source.fact)?.id,
}));

export async function seed(database: Database): Promise<void> {
  // Each insert receives its rows as one JSON value, so there is no SQL to build by hand.
  const insert = (sql: string, rows: unknown[]) => database.query(sql, [JSON.stringify(rows)]);
  await database.exec('BEGIN');
  try {
    await insert(
      `INSERT INTO brain.source (id, kind, title, dated)
       SELECT id, 'note', title, dated
       FROM jsonb_to_recordset($1::jsonb) AS x (id uuid, title text, dated date)
       ON CONFLICT DO NOTHING`,
      [
        ...facts.map(({ source_id, source, dated }) => ({ id: source_id, title: source, dated })),
        ...extraSources,
      ],
    );
    await insert(
      `INSERT INTO brain.fact (id, key, kind, title, body, basis, sensitivity, status, valid_from, valid_to,
                               source_id, expires_at, approved_at)
       SELECT id, key, kind, title, body, coalesce(basis, 'stated'), coalesce(sensitivity, 'personal'),
              coalesce(status, 'approved'), valid_from, valid_to, source_id,
              CASE status WHEN 'proposed' THEN now() + interval '30 days' END,
              CASE WHEN coalesce(status, 'approved') IN ('approved', 'superseded') THEN now() END
       FROM jsonb_to_recordset($1::jsonb) AS x (id uuid, key text, kind text, title text, body text, basis text,
         sensitivity text, status text, valid_from date, valid_to date, source_id uuid)
       ON CONFLICT (id) DO NOTHING`,
      facts,
    );
    await insert(
      `INSERT INTO brain.evidence (fact_id, source_id, relation)
       SELECT fact_id, id, relation FROM jsonb_to_recordset($1::jsonb) AS x (fact_id uuid, id uuid, relation text)
       ON CONFLICT DO NOTHING`,
      extraSources,
    );
    await insert(
      `INSERT INTO brain.document (id, key, kind, title, body, status, approved_at)
       SELECT id, key, kind, title, body, 'approved', now()
       FROM jsonb_to_recordset($1::jsonb) AS x (id uuid, key text, kind text, title text, body text)
       ON CONFLICT (id) DO NOTHING`,
      documents,
    );
    await insert(
      `INSERT INTO brain.project (id, key, title, state, goal, next_step, last_progress, updated_on)
       SELECT id, key, title, state, goal, next_step, last_progress, updated_on
       FROM jsonb_to_recordset($1::jsonb) AS x (id uuid, key text, title text, state text, goal text,
         next_step text, last_progress text, updated_on date)
       ON CONFLICT (id) DO NOTHING`,
      projects,
    );
    await database.exec('COMMIT');
  } catch (error) {
    await database.exec('ROLLBACK');
    throw error;
  }
}

/** Deletes only what `seed` created. */
export async function removeSeed(database: Database): Promise<void> {
  const ids = (rows: { id: string }[]) => [rows.map(({ id }) => id)];
  await database.query('DELETE FROM brain.fact WHERE id = ANY($1::uuid[])', ids(facts));
  await database.query('DELETE FROM brain.document WHERE id = ANY($1::uuid[])', ids(documents));
  await database.query('DELETE FROM brain.project WHERE id = ANY($1::uuid[])', ids(projects));
  await database.query('DELETE FROM brain.source WHERE id = ANY($1::uuid[])', [
    [...facts.map(({ source_id }) => source_id), ...extraSources.map(({ id }) => id)],
  ]);
}

if (import.meta.main) {
  await withOwner(async (database, branch) => {
    const remove = process.argv.includes('--remove');
    await (remove ? removeSeed(database) : seed(database));
    console.log(`${branch}: fictional data ${remove ? 'removed' : 'loaded'}`);
  });
}
