import { DatabaseError, type Query } from '../database';
import { EMBEDDING_MODEL } from '../embeddings';
import type { Basis } from '../memory';

export const KINDS = ['profile', 'experience', 'decision', 'preference', 'reference'] as const;
export type Kind = (typeof KINDS)[number];

/** Dates are ready for the page: DD/MM/YYYY. */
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
  quote: string | null;
  /** Missing when the source is restricted. */
  source: string | null;
  source_kind: string | null;
  /** "hoje", "ontem" or a date, which has no year if it is this one. */
  source_day: string | null;
  created_on: string;
  approved_on: string | null;
  superseded_on: string | null;
  /** Another fact took its place. */
  replaced: boolean;
  valid_from: string | null;
  valid_to: string | null;
  expires_on: string | null;
  days_left: number | null;
  /** A proposal that nobody decided in time. The database refuses to approve it. */
  expired: boolean;
  /** What was proposed, if it was decided in the last minute. Tells the second tap on a button from another decision. */
  just_decided: Pick<Fact, 'key' | 'kind' | 'title' | 'body'> | null;
  /** False until the embedding exists. Meanwhile the search finds the fact by its words only. */
  has_embedding: boolean;
  /** Null when no fact in use has its key. */
  related: Related[] | null;
}

/** A fact in use whose key begins like that of another one. Only one with the very same key brings its text. */
export interface Related extends Seen {
  key: string;
  kind: Kind;
  title: string;
  body: string | null;
  approved_on: string;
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

const day = (moment: string) => `to_char(brain.local_date(${moment}), 'DD/MM/YYYY')`;

/**
 * The approved facts that an approval with this key would collide with, and the ones with a similar name. A proposal has
 * no period, so a fact that ended or has not started counts too, as it does for one_approved_fact_per_key.
 */
const related = (key: string, id: string) => `
  CASE WHEN EXISTS (SELECT FROM brain.fact AS other
                    WHERE other.key = ${key} AND other.status = 'approved' AND other.id <> ${id})
  THEN (SELECT json_agg(json_build_object(
          'id', other.id, 'version', other.xmin::text, 'key', other.key, 'kind', other.kind, 'title', other.title,
          'body', CASE WHEN other.key = ${key} THEN other.body END, 'approved_on', ${day('other.approved_at')}
        ) ORDER BY other.key, other.valid_from, other.id)
        FROM brain.fact AS other
        WHERE other.status = 'approved' AND starts_with(other.key, ${key}) AND other.id <> ${id})
  END`;

// Postgres gives a row another xmin each time someone changes it.
const FACT = `
  fact.id, fact.xmin::text AS version, status, fact.key, fact.kind, fact.title, fact.body, basis,
  excerpt AS quote, source.title AS source, source.kind AS source_kind,
  CASE dated WHEN brain.local_date() THEN 'hoje' WHEN brain.local_date() - 1 THEN 'ontem'
    ELSE to_char(dated, CASE WHEN date_part('year', dated) = date_part('year', brain.local_date()) THEN 'DD/MM'
                             ELSE 'DD/MM/YYYY' END) END AS source_day,
  ${day('created_at')} AS created_on, ${day('approved_at')} AS approved_on, ${day('superseded_at')} AS superseded_on,
  replaced_by IS NOT NULL AS replaced, to_char(valid_from, 'DD/MM/YYYY') AS valid_from,
  to_char(valid_to, 'DD/MM/YYYY') AS valid_to, ${day('expires_at')} AS expires_on,
  brain.local_date(expires_at) - brain.local_date() AS days_left,
  status = 'proposed' AND expires_at <= now() AS expired,
  (SELECT json_build_object('key', decision.key, 'kind', decision.kind, 'title', decision.title, 'body', decision.body)
   FROM brain.decision
   WHERE fact_id = fact.id AND decided_at > now() - interval '1 minute') AS just_decided,
  EXISTS (SELECT FROM brain.passage WHERE fact_id = fact.id AND embedding IS NOT NULL) AS has_embedding,
  ${related('fact.key', 'fact.id')} AS related`;
const FROM_FACT = 'FROM brain.fact LEFT JOIN brain.source ON source.id = source_id';
const PENDING = `status = 'proposed' AND expires_at > now()`;
const WITHOUT_EMBEDDING = `
  FROM brain.passage JOIN brain.fact ON fact.id = fact_id
  WHERE status = 'approved' AND embedding_model IS DISTINCT FROM '${EMBEDDING_MODEL}'`;

/** What the top of every page shows. */
export interface Counts {
  pending: number;
  /** Decisions of the last 24 hours, for as long as they can be undone. */
  recent: number;
}
const RECENT = `decided_at > now() - interval '1 day'`;
const COUNTS = `
  (SELECT count(*)::int FROM brain.fact WHERE ${PENDING}) AS pending,
  (SELECT count(*)::int FROM brain.decision WHERE ${RECENT}) AS recent`;

export interface Decision extends Seen {
  status: Fact['status'];
  title: string;
  /** Equal for the ones that were rejected together. */
  moment: string;
  can_undo: boolean;
  /** How many facts it took the place of. */
  replaced: number;
  /** How many facts stayed in use about the subject that was proposed. */
  kept: number;
}
const DECISION = `
  SELECT fact.id, fact.xmin::text AS version, status, fact.title, decided_at::text AS moment,
         status IN ('approved', 'rejected') AND expires_at > now()
           AND ${RECENT} AS can_undo,
         (SELECT count(*)::int FROM brain.fact AS other
          WHERE other.replaced_by = fact.id AND other.superseded_at >= decided_at) AS replaced,
         (SELECT count(*)::int FROM brain.fact AS other
          WHERE other.key = decision.key AND other.status = 'approved' AND other.id <> fact.id) AS kept
  FROM brain.decision JOIN brain.fact ON fact.id = fact_id`;

export const PAGE_SIZE = 50;

export interface Queue extends Counts {
  /** The oldest first. */
  proposals: Fact[];
  /** Decisions since the owner signed in, and how many of the last ten were not rejections. */
  sitting: number;
  approvals: number;
  /** The decision asked for, with the others of the same moment. */
  done: Decision[];
}

/** Everything the main page needs, in one round trip. */
export async function readQueue(query: Query, since: Date, done: string | null): Promise<Queue> {
  const [queue] = await query<Queue>(
    `SELECT
       (SELECT coalesce(json_agg(proposal ORDER BY created_at, id), '[]')
        FROM (SELECT ${FACT}, created_at ${FROM_FACT}
              WHERE ${PENDING} ORDER BY created_at, fact.id LIMIT ${PAGE_SIZE}) AS proposal) AS proposals,
       (SELECT count(*)::int FROM brain.decision WHERE decided_at >= $1) AS sitting,
       (SELECT count(*)::int
        FROM (SELECT fact_id FROM brain.decision WHERE decided_at >= $1 ORDER BY decided_at DESC LIMIT 10) AS last
        JOIN brain.fact ON fact.id = fact_id WHERE status <> 'rejected') AS approvals,
       (SELECT coalesce(json_agg(made), '[]')
        FROM (${DECISION} WHERE decided_at = (SELECT decided_at FROM brain.decision WHERE fact_id = $2)
              ORDER BY fact.id LIMIT ${PAGE_SIZE}) AS made) AS done,
       ${COUNTS}`,
    [since.toISOString(), done],
  );
  return queue as Queue;
}

export interface Recent extends Counts {
  /** The latest first. */
  decisions: Decision[];
  /** The title of the proposal that has just come back. */
  back: string | null;
}

export async function readRecent(query: Query, back: string | null): Promise<Recent> {
  const [recent] = await query<Recent>(
    `SELECT
       (SELECT coalesce(json_agg(made ORDER BY moment DESC, id), '[]')
        FROM (${DECISION} WHERE ${RECENT}) AS made) AS decisions,
       (SELECT title FROM brain.fact WHERE id = $1 AND ${PENDING}) AS back,
       ${COUNTS}`,
    [back],
  );
  return recent as Recent;
}

export async function readCounts(query: Query): Promise<Counts> {
  const [counts] = await query<Counts>(`SELECT ${COUNTS}`, []);
  return counts as Counts;
}

export interface Memory extends Counts {
  /** The latest first, with the beginning of each text. */
  facts: Pick<Fact, 'id' | 'title' | 'body'>[];
  /** The fact asked for, or else the first of the list. */
  shown: Fact | null;
  in_use: number;
  out_of_use: number;
  without_embedding: number;
}

/** Facts in use, or the ones that are not. When a fact is asked for, the list is the one where it is. */
export async function readMemory(
  query: Query,
  { words, old, id }: { words: string; old: boolean; id: string | null },
): Promise<Memory> {
  const [memory] = await query<Memory>(
    `WITH list AS MATERIALIZED (
       SELECT id, title, left(body, 200) AS body, coalesce(superseded_at, approved_at) AS moment FROM brain.fact
       WHERE status = coalesce((SELECT status FROM brain.fact WHERE id = $3), $1)
         AND position(lower(public.unaccent($2)) IN lower(public.unaccent(concat_ws(' ', key, title, body)))) > 0
       ORDER BY moment DESC, id LIMIT ${PAGE_SIZE}
     )
     SELECT
       (SELECT coalesce(json_agg(list ORDER BY moment DESC, id), '[]') FROM list) AS facts,
       (SELECT row_to_json(chosen)
        FROM (SELECT ${FACT} ${FROM_FACT}
              WHERE fact.id = coalesce($3, (SELECT id FROM list ORDER BY moment DESC, id LIMIT 1))) AS chosen) AS shown,
       (SELECT count(*)::int FROM brain.fact WHERE status = 'approved') AS in_use,
       (SELECT count(*)::int FROM brain.fact WHERE status = 'superseded') AS out_of_use,
       (SELECT count(DISTINCT fact_id)::int ${WITHOUT_EMBEDDING}
          -- The ones of the last minute are still being prepared.
          AND fact_id NOT IN (SELECT decision.fact_id FROM brain.decision
                              WHERE decided_at > now() - interval '1 minute')) AS without_embedding,
       ${COUNTS}`,
    [old ? 'superseded' : 'approved', words, id],
  );
  return memory as Memory;
}

export async function getFact(query: Query, id: string): Promise<Fact | null> {
  const [fact] = await query<Fact>(`SELECT ${FACT} ${FROM_FACT} WHERE fact.id = $1`, [id]);
  return fact ?? null;
}

/** The same as Fact.related, for a key that is not the one of the proposal. */
export async function findRelated(query: Query, key: string, except: string): Promise<Related[] | null> {
  const sql = `SELECT ${related('$1::text', '$2::uuid')} AS related`;
  const [row] = await query<Pick<Fact, 'related'>>(sql, [key, except]);
  return row?.related ?? null;
}

/** "changed": something is not as the owner saw it, so nothing was done. "key_taken": a fact in use has the key. */
export type Outcome = 'done' | 'changed' | 'key_taken';

async function change<Row>(query: Query, sql: string, params: unknown[]) {
  try {
    const rows = await query<Row>(sql, params);
    return { outcome: rows.length > 0 ? ('done' as const) : ('changed' as const), rows };
  } catch (error) {
    // Exclusion constraint: one_approved_fact_per_key.
    if (!(error instanceof DatabaseError && error.code === '23P01')) throw error;
    return { outcome: 'key_taken' as const, rows: [] };
  }
}

const ids = (seen: Seen[]) => seen.map(({ id }) => id);
const versions = (seen: Seen[]) => seen.map(({ version }) => version);

/**
 * Puts a fact in use and retires the ones it replaces, all or nothing: it is one statement, and both changes wait for
 * every row to be locked in the version that the owner saw.
 */
async function putInUse(
  query: Query,
  from: 'proposed' | 'superseded',
  seen: Seen,
  replaced: Seen[],
  fields: Partial<Fields> = {},
): Promise<Outcome> {
  const { outcome } = await change(
    query,
    `WITH chosen AS (
       SELECT id, coalesce($5, key) AS new_key FROM brain.fact
       WHERE id = $1 AND xmin::text = $2 AND status = '${from}' FOR UPDATE
     ), current AS (
       SELECT id FROM brain.fact
       WHERE (id, xmin::text) IN (SELECT * FROM unnest($3::uuid[], $4::text[]))
         AND key = (SELECT new_key FROM chosen) AND status = 'approved'
       FOR UPDATE
     ), retired AS (
       UPDATE brain.fact SET status = 'superseded', superseded_at = now(), replaced_by = $1
       WHERE id IN (SELECT id FROM current) AND (SELECT count(*) FROM current) = cardinality($3::uuid[])
       RETURNING id
     )
     UPDATE brain.fact
     SET status = 'approved', approved_at = coalesce(approved_at, now()), superseded_at = NULL, replaced_by = NULL,
         key = coalesce($5, key), kind = coalesce($6, kind), title = coalesce($7, title), body = coalesce($8, body)
     -- Counting them makes the retirement happen first, which frees the key.
     WHERE id IN (SELECT id FROM chosen) AND (SELECT count(*) FROM retired) = cardinality($3::uuid[])
     RETURNING id`,
    [
      seen.id,
      seen.version,
      ids(replaced),
      versions(replaced),
      fields.key ?? null,
      fields.kind ?? null,
      fields.title ?? null,
      fields.body ?? null,
    ],
  );
  return outcome;
}

export const approve = (query: Query, seen: Seen, fields: Fields, replaced: Seen[]) =>
  putInUse(query, 'proposed', seen, replaced, fields);

export const restore = (query: Query, seen: Seen, replaced: Seen[]) =>
  putInUse(query, 'superseded', seen, replaced);

/** Returns the ones that were rejected. The others changed or were decided in the meantime. */
export const reject = (query: Query, seen: Seen[]) =>
  query<{ id: string }>(
    `UPDATE brain.fact SET status = 'rejected'
     WHERE (id, xmin::text) IN (SELECT * FROM unnest($1::uuid[], $2::text[])) AND status = 'proposed' RETURNING id`,
    [ids(seen), versions(seen)],
  );

/**
 * Makes them proposals again, as they were, and puts back in use what each one replaced last. All or nothing. The
 * database keeps the words that were proposed and decides until when this works: see brain.check_change().
 */
export async function undo(query: Query, seen: Seen[]): Promise<{ outcome: Outcome; restored: string[] }> {
  const { outcome, rows } = await change<{ id: string; restored: boolean }>(
    query,
    `WITH decided AS (
       SELECT id, decided_at FROM brain.fact JOIN brain.decision ON fact_id = id
       WHERE (id, fact.xmin::text) IN (SELECT * FROM unnest($1::uuid[], $2::text[]))
         AND status IN ('approved', 'rejected') AND expires_at > now() AND ${RECENT}
       FOR UPDATE OF fact
     ), latest AS (
       -- A fact that went out of use and came back may have replaced others before, which had the same key.
       SELECT replaced_by, max(superseded_at) AS superseded_at FROM brain.fact JOIN decided ON replaced_by = decided.id
       WHERE superseded_at >= decided_at GROUP BY replaced_by
     ), undone AS (
       UPDATE brain.fact SET status = 'proposed'
       WHERE id IN (SELECT id FROM decided) AND (SELECT count(*) FROM decided) = cardinality($1::uuid[])
       RETURNING id
     ), restored AS (
       UPDATE brain.fact SET status = 'approved', superseded_at = NULL, replaced_by = NULL
       -- Counting them makes the undoing happen first, which frees the key.
       WHERE (replaced_by, superseded_at) IN (SELECT * FROM latest) AND status = 'superseded'
         AND (SELECT count(*) FROM undone) = cardinality($1::uuid[])
       RETURNING id
     )
     SELECT id, false AS restored FROM undone UNION ALL SELECT id, true FROM restored`,
    [ids(seen), versions(seen)],
  );
  return { outcome, restored: rows.filter(({ restored }) => restored).map(({ id }) => id) };
}

/** Whether all of them are proposals that still wait. */
export async function areWaiting(query: Query, seen: Seen[]): Promise<boolean> {
  const [row] = await query<{ waiting: boolean }>(
    `SELECT count(*) = cardinality($1::uuid[]) AS waiting FROM brain.fact WHERE id = ANY ($1::uuid[]) AND ${PENDING}`,
    [ids(seen)],
  );
  return row?.waiting ?? false;
}

/** From here on, its approval cannot be undone: see brain.check_change(). */
export async function correct(query: Query, seen: Seen, fields: Fields): Promise<Outcome> {
  const { outcome } = await change(
    query,
    `UPDATE brain.fact SET key = $3, kind = $4, title = $5, body = $6
     WHERE id = $1 AND xmin::text = $2 AND status = 'approved' RETURNING id`,
    [seen.id, seen.version, fields.key, fields.kind, fields.title, fields.body],
  );
  return outcome;
}

export async function retire(query: Query, seen: Seen): Promise<Outcome> {
  const { outcome } = await change(
    query,
    `UPDATE brain.fact SET status = 'superseded', superseded_at = now()
     WHERE id = $1 AND xmin::text = $2 AND status = 'approved' RETURNING id`,
    [seen.id, seen.version],
  );
  return outcome;
}

/** Texts that still need an embedding: those of some facts, or of any when `factIds` is null. */
export const passagesToEmbed = (query: Query, factIds: string[] | null) =>
  query<{ id: string; text: string }>(
    `SELECT passage.id, passage.title || E'\\n' || passage.body AS text ${WITHOUT_EMBEDDING}
       AND ($1::uuid[] IS NULL OR fact_id = ANY ($1)) ORDER BY passage.id LIMIT 20`,
    [factIds],
  );

/** A passage gets another ID when its text changes, so a vector never lands on a text it was not made from. */
export const saveEmbeddings = (query: Query, passages: { id: string }[], vectors: string[]) =>
  query(
    `UPDATE brain.passage SET embedding = new.embedding, embedding_model = $1
     FROM unnest($2::bigint[], $3::vector[]) AS new (id, embedding) WHERE passage.id = new.id`,
    [EMBEDDING_MODEL, passages.map(({ id }) => id), vectors],
  );

/**
 * Deletes the proposals that expired, rejected ones included, then the conversations that nothing uses, and the words
 * that were proposed once the decision cannot be undone.
 */
export async function clearExpired(query: Query) {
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
  const decisions = await query(
    `DELETE FROM brain.decision WHERE decided_at <= now() - interval '1 day' RETURNING fact_id`,
    [],
  );
  return { facts: facts.length, sources: sources.length, decisions: decisions.length };
}
