import { DatabaseError, type Query } from '../database';
import type { Basis } from '../memory';

export const KINDS = ['profile', 'experience', 'decision', 'preference', 'reference'] as const;
export type Kind = (typeof KINDS)[number];

export interface Fact {
  id: string;
  /** Changes whenever the row does; see Seen. */
  version: string;
  status: 'proposed' | 'approved' | 'rejected' | 'superseded';
  key: string | null;
  kind: Kind | null;
  title: string;
  body: string;
  basis: Basis;
  source: string | null;
  quote: string | null;
  source_date: string | null;
  created_on: string;
  approved_on: string | null;
  superseded_on: string | null;
  valid_from: string | null;
  valid_to: string | null;
  expires_on: string | null;
  days_left: number | null;
  /** A proposal that nobody decided in time. The database refuses to approve it. */
  expired: boolean;
  /** False until the embedding exists. Meanwhile the search finds the fact by its words only. */
  has_embedding: boolean;
}

/** What the owner can change. */
export interface Fields {
  key: string;
  kind: string;
  title: string;
  body: string;
}

/** A fact as it was on the owner's screen. A decision about another version of it changes nothing. */
export type Seen = Pick<Fact, 'id' | 'version'>;

// Postgres gives a row another xmin each time someone changes it.
const SELECT_FACT = `
  SELECT fact.id, fact.xmin::text AS version, status, key, fact.kind, fact.title, body, basis,
         source.title AS source, excerpt AS quote, dated::text AS source_date,
         brain.local_date(created_at)::text AS created_on, brain.local_date(approved_at)::text AS approved_on,
         brain.local_date(superseded_at)::text AS superseded_on, valid_from::text, valid_to::text,
         brain.local_date(expires_at)::text AS expires_on, brain.local_date(expires_at) - brain.local_date() AS days_left,
         status = 'proposed' AND expires_at <= now() AS expired,
         EXISTS (SELECT FROM brain.passage WHERE fact_id = fact.id AND embedding IS NOT NULL) AS has_embedding`;
const FROM_FACT = 'FROM brain.fact LEFT JOIN brain.source ON source.id = source_id';

export const PAGE_SIZE = 50;

export async function listProposals(query: Query) {
  const rows = await query<Fact & { key_taken: boolean; total: number }>(
    `${SELECT_FACT},
            EXISTS (SELECT FROM brain.fact AS other WHERE other.key = fact.key AND other.status = 'approved') AS key_taken,
            count(*) OVER ()::int AS total
     ${FROM_FACT} WHERE status = 'proposed' AND expires_at > now() ORDER BY created_at DESC, id LIMIT ${PAGE_SIZE}`,
    [],
  );
  return { proposals: rows, total: rows[0]?.total ?? 0 };
}

/** Approved facts, or the ones that are not used anymore, the latest first. */
export function listFacts(query: Query, words: string, old: boolean): Promise<Fact[]> {
  return query<Fact>(
    `${SELECT_FACT} ${FROM_FACT}
     WHERE status = $1
       AND position(lower(public.unaccent($2)) IN lower(public.unaccent(concat_ws(' ', key, fact.title, body)))) > 0
     ORDER BY coalesce(superseded_at, approved_at) DESC, id LIMIT ${PAGE_SIZE}`,
    [old ? 'superseded' : 'approved', words],
  );
}

export async function getFact(query: Query, id: string): Promise<Fact | null> {
  const [fact] = await query<Fact>(`${SELECT_FACT} ${FROM_FACT} WHERE fact.id = $1`, [id]);
  return fact ?? null;
}

/**
 * The approved facts that an approval with this key would collide with. A proposal has no period, so that is all of
 * them, also one that ended or has not started: the same facts that one_approved_fact_per_key refuses.
 */
export function factsWithKey(query: Query, key: string, except: string): Promise<Fact[]> {
  return query<Fact>(
    `${SELECT_FACT} ${FROM_FACT} WHERE key = $1 AND status = 'approved' AND fact.id <> $2 ORDER BY valid_from, id`,
    [key, except],
  );
}

/** "changed": something is not as the owner saw it, so nothing was done. "key_taken": an approved fact has the key. */
export type Outcome = 'done' | 'changed' | 'key_taken';

async function change(query: Query, sql: string, params: unknown[]): Promise<Outcome> {
  try {
    return (await query(sql, params)).length > 0 ? 'done' : 'changed';
  } catch (error) {
    // Exclusion constraint: one_approved_fact_per_key.
    if (error instanceof DatabaseError && error.code === '23P01') return 'key_taken';
    throw error;
  }
}

const ids = (seen: Seen[]) => seen.map(({ id }) => id);
const versions = (seen: Seen[]) => seen.map(({ version }) => version);

/**
 * Approves a proposal with the owner's text and retires the facts it replaces, all or nothing: it is one statement, and
 * both changes wait for every row to be locked in the version that the owner saw.
 */
export function approve(query: Query, seen: Seen, fields: Fields, replaced: Seen[]): Promise<Outcome> {
  return change(
    query,
    `WITH proposal AS (
       SELECT id FROM brain.fact WHERE id = $1 AND xmin::text = $2 AND status = 'proposed' FOR UPDATE
     ), current AS (
       SELECT id FROM brain.fact
       WHERE (id, xmin::text) IN (SELECT * FROM unnest($7::uuid[], $8::text[])) AND key = $3 AND status = 'approved'
       FOR UPDATE
     ), ready AS (
       SELECT proposal.id FROM proposal WHERE (SELECT count(*) FROM current) = cardinality($7::uuid[])
     ), retired AS (
       UPDATE brain.fact SET status = 'superseded', superseded_at = now()
       WHERE id IN (SELECT id FROM current) AND EXISTS (SELECT FROM ready) RETURNING id
     )
     UPDATE brain.fact SET status = 'approved', approved_at = now(), key = $3, kind = $4, title = $5, body = $6
     -- Counting them makes the retirement happen first, which frees the key.
     WHERE id IN (SELECT id FROM ready) AND (SELECT count(*) FROM retired) = cardinality($7::uuid[])
     RETURNING id`,
    [
      seen.id,
      seen.version,
      fields.key,
      fields.kind,
      fields.title,
      fields.body,
      ids(replaced),
      versions(replaced),
    ],
  );
}

/** Returns how many were rejected. The others changed or were decided in the meantime. */
export async function reject(query: Query, seen: Seen[]): Promise<number> {
  const rows = await query(
    `UPDATE brain.fact SET status = 'rejected'
     WHERE (id, xmin::text) IN (SELECT * FROM unnest($1::uuid[], $2::text[])) AND status = 'proposed' RETURNING id`,
    [ids(seen), versions(seen)],
  );
  return rows.length;
}

export const correct = (query: Query, seen: Seen, { key, kind, title, body }: Fields) =>
  change(
    query,
    `UPDATE brain.fact SET key = $3, kind = $4, title = $5, body = $6
     WHERE id = $1 AND xmin::text = $2 AND status = 'approved' RETURNING id`,
    [seen.id, seen.version, key, kind, title, body],
  );

export const retire = (query: Query, seen: Seen) =>
  change(
    query,
    `UPDATE brain.fact SET status = 'superseded', superseded_at = now()
     WHERE id = $1 AND xmin::text = $2 AND status = 'approved' RETURNING id`,
    [seen.id, seen.version],
  );

export const restore = (query: Query, seen: Seen) =>
  change(
    query,
    `UPDATE brain.fact SET status = 'approved', superseded_at = NULL
     WHERE id = $1 AND xmin::text = $2 AND status = 'superseded' RETURNING id`,
    [seen.id, seen.version],
  );

const WITHOUT_EMBEDDING = `
  FROM brain.passage JOIN brain.fact ON fact.id = fact_id
  WHERE status = 'approved' AND embedding_model IS DISTINCT FROM $1`;

export async function countWithoutEmbedding(query: Query, model: string): Promise<number> {
  const [row] = await query<{ facts: number }>(
    `SELECT count(DISTINCT fact_id)::int AS facts ${WITHOUT_EMBEDDING}`,
    [model],
  );
  return row?.facts ?? 0;
}

/** Texts that still need an embedding: those of one fact, or of any when `factId` is null. */
export const passagesToEmbed = (query: Query, model: string, factId: string | null) =>
  query<{ id: string; text: string }>(
    `SELECT passage.id, passage.title || E'\\n' || passage.body AS text ${WITHOUT_EMBEDDING}
       AND ($2::uuid IS NULL OR fact_id = $2) ORDER BY passage.id LIMIT 20`,
    [model, factId],
  );

/** A passage gets another ID when its text changes, so a vector never lands on a text it was not made from. */
export const saveEmbeddings = (query: Query, model: string, passages: { id: string }[], vectors: string[]) =>
  query(
    `UPDATE brain.passage SET embedding = new.embedding, embedding_model = $1
     FROM unnest($2::bigint[], $3::vector[]) AS new (id, embedding) WHERE passage.id = new.id`,
    [model, passages.map(({ id }) => id), vectors],
  );

/** Deletes the proposals that expired, rejected ones included, and then the conversations that nothing uses. */
export async function clearExpired(query: Query): Promise<{ facts: number; sources: number }> {
  const facts = await query(
    `DELETE FROM brain.fact WHERE status IN ('proposed', 'rejected') AND expires_at <= now() RETURNING id`,
    [],
  );
  const sources = await query(
    `DELETE FROM brain.source WHERE kind = 'conversation'
       AND NOT EXISTS (SELECT FROM brain.fact WHERE source_id = source.id)
       AND NOT EXISTS (SELECT FROM brain.evidence WHERE source_id = source.id) RETURNING id`,
    [],
  );
  return { facts: facts.length, sources: sources.length };
}
