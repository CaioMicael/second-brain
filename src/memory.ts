import type { Query } from './database';

/** How long the owner has to review a proposal. */
const PROPOSAL_DAYS = 30;

export interface Source {
  title: string;
  date: string;
  relation: 'supports' | 'contradicts';
  quote: string | null;
}

export interface Memory {
  id: string;
  type: 'fact' | 'document' | 'project';
  key: string;
  kind: string;
  title: string;
  text: string;
  sensitivity: 'public' | 'personal';
  date: string;
  valid_from: string | null;
  valid_to: string | null;
  sources: Source[];
}

/** The whole text of one memory and where it came from, or null if this role cannot see it. */
export async function readMemory(query: Query, id: string): Promise<Memory | null> {
  const [memory] = await query<Memory>(
    `SELECT id, type, key, kind, title, body AS text, sensitivity,
            date::text, valid_from::text, valid_to::text,
            (SELECT coalesce(json_agg(json_build_object(
                      'title', source.title, 'date', source.dated, 'relation', relation, 'quote', excerpt
                    ) ORDER BY relation DESC, dated), '[]')
             FROM (SELECT source_id, 'supports' AS relation FROM brain.fact WHERE fact.id = $1
                   UNION SELECT source_id, relation FROM brain.evidence WHERE fact_id = $1) AS link
             JOIN brain.source ON source.id = source_id) AS sources
     FROM brain.memory WHERE id = $1`,
    [id],
  );
  return memory ?? null;
}

export interface Proposal {
  title: string;
  text: string;
  key?: string | undefined;
  kind?: string | undefined;
  quote?: string | undefined;
}

export interface SavedProposal {
  id: string;
  status: 'pending';
  expires_at: string;
}

/**
 * Stores a proposal for the owner to review. Row level security keeps it out of every answer until then, and
 * even this role cannot read it back. That is why the IDs are made here instead of being returned by the
 * insert.
 */
export async function proposeMemory(
  query: Query,
  proposal: Proposal,
  client: string,
): Promise<SavedProposal> {
  const id = crypto.randomUUID();
  const now = new Date();
  const expires = new Date(now.getTime() + PROPOSAL_DAYS * 24 * 60 * 60 * 1000).toISOString();
  await query(
    `WITH origin AS (
       INSERT INTO brain.source (id, kind, title, excerpt, dated)
       VALUES ($1, 'conversation', $2, $3, $4) ON CONFLICT DO NOTHING
     )
     INSERT INTO brain.fact (id, key, kind, title, body, basis, source_id, expires_at)
     VALUES ($5, $6, $7, $8, $9, $10, $1, $11)
     -- Only when a retry repeats an insert that had worked, because the ID is new.
     ON CONFLICT DO NOTHING`,
    [
      crypto.randomUUID(),
      `conversa (${client})`.slice(0, 200),
      proposal.quote ?? null,
      now.toISOString().slice(0, 10),
      id,
      proposal.key ?? null,
      proposal.kind ?? null,
      proposal.title,
      proposal.text,
      // Without the person's own words, assume that the model concluded it.
      proposal.quote ? 'stated' : 'inferred',
      expires,
    ],
  );
  return { id, status: 'pending', expires_at: expires };
}
