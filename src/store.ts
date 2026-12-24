import type { Env } from './config';
import { checkDatabaseUrl, DatabaseError, openDatabase } from './database';
import { EMBEDDING_MODEL, embed } from './embeddings';
import { log } from './log';
import { type Memory, type Proposal, proposeMemory, readMemory, type SavedProposal } from './memory';
import { type SearchHit, searchMemory } from './search';

const EMBEDDING_TIMEOUT_MS = 4_000;
const MAYBE_SAVED =
  'The memory database did not confirm. The proposal may have been saved, so do not send it again: tell the user to look for it in the pending proposals first.';

export interface SearchResult {
  /** "words_only" when the embedding model failed. */
  mode: 'hybrid' | 'words_only';
  results: SearchHit[];
}

/** What the tools can do. There is no way to approve, change or delete here, nor in the database role. */
export interface Store {
  search(queries: string[], limit: number): Promise<SearchResult>;
  read(id: string): Promise<Memory | null>;
  propose(proposal: Proposal): Promise<SavedProposal>;
}

/** `client` is recorded with each search and proposal. */
export function openStore(env: Env, client: string): Store {
  const url = checkDatabaseUrl(env.MCP_DATABASE_URL);
  if (!url) {
    log('database_error', { code: 'not_configured' });
    throw new Error('The memory database is not configured yet.');
  }
  const query = openDatabase(url);
  return {
    async search(queries, limit) {
      const embeddings = await embedQueries(env.AI, queries);
      const request = { queries, embeddings, embeddingModel: EMBEDDING_MODEL, limit };
      const results = await searchMemory(query, { ...request, client }).catch((error) => {
        if (!(error instanceof DatabaseError && error.refused)) throw error;
        // Writing the record may be what was refused, for example when the storage is full. The answer matters more.
        log('usage_not_recorded');
        return searchMemory(query, { ...request, client: null });
      });
      return { mode: embeddings ? 'hybrid' : 'words_only', results };
    },
    read: (id) => readMemory(query, id),
    propose: (proposal) =>
      proposeMemory(query, proposal, client).catch((error) => {
        if (!(error instanceof DatabaseError && error.uncertain)) throw error;
        throw new Error(MAYBE_SAVED);
      }),
  };
}

/** Returns null when Workers AI fails or takes too long (its free quota is per day): words still work. */
async function embedQueries(ai: Ai, queries: string[]): Promise<string[] | null> {
  const signal = AbortSignal.timeout(EMBEDDING_TIMEOUT_MS);
  // The binding is not known to always stop at the signal, so do not wait for it either.
  const timeout = new Promise<never>((_, reject) => {
    signal.addEventListener('abort', () => reject(signal.reason));
  });
  try {
    const run = embed((model, input, options) => ai.run(model, input, options), queries, signal);
    return await Promise.race([run, timeout]);
  } catch (error) {
    const { name, message } = error as Error;
    // Cloudflare starts the message with a number, and 3036 means that the daily free quota is gone:
    // https://developers.cloudflare.com/workers-ai/platform/errors/
    log('embedding_failed', { reason: name, code: /^(\d{4}):/.exec(message)?.[1] });
    return null;
  }
}
