import type { Query } from './database';

export interface SearchHit {
  id: string;
  type: 'fact' | 'document' | 'project';
  key: string;
  title: string;
  snippet: string;
  date: string;
  source: string | null;
  sensitivity: 'public' | 'personal';
}

export interface SearchRequest {
  /** The same question in other words. Each one is searched on its own and the rankings are merged. */
  queries: string[];
  /** One vector per query, or null to search by words only. */
  embeddings: string[] | null;
  embeddingModel: string;
  limit: number;
  /** Who asked, for the usage record. */
  client: string;
}

/**
 * Hybrid search in one round trip. Each query ranks the passages twice, by words and by meaning, and
 * reciprocal rank fusion (RRF) adds the rankings up: a passage near the top of several lists wins. 60 is the
 * usual RRF constant, and only the first 50 of each list count.
 *
 * A match by words weighs as much as the share of the query's words it has. Without that, "alergia da
 * Helena" would give a full vote to every note that merely mentions Helena.
 *
 * Row level security already hides whatever is not approved, current and unrestricted.
 */
const SEARCH = `
WITH query AS (
  SELECT n, embedding,
         tsvector_to_array(to_tsvector('brain.portuguese', text)) AS lexemes,
         -- Any of the words is enough to match.
         replace(plainto_tsquery('brain.portuguese', text)::text, '&', '|')::tsquery AS words
  FROM unnest($1::text[], $2::vector[]) WITH ORDINALITY AS input (text, embedding, n)
), ranked AS (
  SELECT id,
         (SELECT count(*) FROM unnest(lexemes) AS lexeme WHERE lexeme = ANY (tsvector_to_array(search)))
           / cardinality(lexemes)::numeric AS weight,
         row_number() OVER (PARTITION BY n ORDER BY ts_rank(search, words, 1) DESC, id) AS rank
  FROM query JOIN brain.passage ON search @@ words
  UNION ALL
  SELECT id, 1, row_number() OVER (PARTITION BY n ORDER BY passage.embedding <=> query.embedding, id)
  FROM query JOIN brain.passage ON query.embedding IS NOT NULL AND embedding_model = $3
), scored AS (
  SELECT id, sum(weight / (60 + rank)) AS score FROM ranked WHERE rank <= 50 GROUP BY id
), best AS (
  -- A document can match in several sections: keep its best one.
  SELECT DISTINCT ON (memory_id) memory_id, score, body
  FROM scored JOIN brain.passage USING (id)
  ORDER BY memory_id, score DESC, id
), found AS (
  SELECT * FROM best ORDER BY score DESC, memory_id LIMIT $4
), recorded AS (
  INSERT INTO brain.usage (client, queries, returned)
  SELECT $5, $1, coalesce(array_agg(memory_id), '{}') FROM found
)
SELECT memory.id, type, key, title, sensitivity, source, date::text,
       CASE WHEN length(found.body) > 400 THEN left(found.body, 400) || '…' ELSE found.body END AS snippet
FROM found JOIN brain.memory ON memory.id = memory_id
ORDER BY score DESC, memory_id`;

export function searchMemory(query: Query, request: SearchRequest): Promise<SearchHit[]> {
  const { queries, embeddings, embeddingModel, limit, client } = request;
  return query<SearchHit>(SEARCH, [queries, embeddings, embeddingModel, limit, client]);
}
