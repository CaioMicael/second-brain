import { tryEmbed } from './ai';
import type { Env } from './config';
import { checkDatabaseUrl, DatabaseError, openDatabase } from './database';
import { EMBEDDING_MODEL } from './embeddings';
import { log } from './log';
import { type Memory, type Proposal, proposeMemory, readMemory, type SavedProposal } from './memory';
import { type SearchHit, searchMemory } from './search';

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
  const url = checkDatabaseUrl(env.MCP_DATABASE_URL, 'brain_mcp');
  if (!url) {
    log('database_error', { code: 'not_configured' });
    throw new Error('The memory database is not configured yet.');
  }
  const query = openDatabase(url);
  return {
    async search(queries, limit) {
      const embeddings = await tryEmbed(env.AI, queries);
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
