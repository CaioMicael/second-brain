import type { Fact } from './facts';
import { queuePage } from './pages/decide';
import { memoryPage } from './pages/memory';

const WORDS = 'Um texto de exemplo.';
const SAMPLE: Fact = {
  ...{
    id: 'sample',
    version: '1',
    status: 'proposed',
    key: 'exemplo',
    kind: 'decision',
    title: WORDS,
    body: WORDS,
  },
  ...{ basis: 'stated', quote: WORDS, source: WORDS, source_kind: 'conversation', source_day: 'hoje' },
  ...{
    created_on: '',
    approved_on: null,
    superseded_on: null,
    replaced: false,
    valid_from: null,
    valid_to: null,
  },
  ...{
    expires_on: '',
    days_left: 30,
    expired: false,
    just_decided: null,
    has_embedding: true,
    related: null,
  },
};

/**
 * Builds the two main pages once while the Worker starts, so that V8 compiles them then and not during the first
 * request: see warmUpMcp() in src/mcp.ts. The words are made up, and the result goes nowhere.
 */
export function warmUpPages(): void {
  const session = { githubUserId: '', formToken: '', since: new Date(0) };
  const counts = { pending: 3, recent: 1 };
  // Some with symbols, strange letters, an address and something hidden, for the rules that ordinary texts never reach. V8
  // compiles an expression for good the second time it is used.
  const odd = ['é → ✅', 'exemplọ.example', '\u0440', 'a\u200bb'].map((title) => ({
    ...SAMPLE,
    title,
    body: title,
    quote: title,
  }));
  const proposals = [SAMPLE, ...odd, ...odd];
  const made = { ...SAMPLE, moment: '', can_undo: true, replaced: 0, kept: 0 };
  queuePage(
    session,
    { ...counts, proposals, sitting: 1, approvals: 1, done: [made] },
    {
      ...{ id: null, view: 'card', list: 'aside', later: [], back: 0, missed: 0, draft: null, problem: null },
    },
  );
  memoryPage(
    session,
    {
      ...counts,
      facts: [SAMPLE],
      shown: { ...SAMPLE, status: 'approved' },
      in_use: 1,
      out_of_use: 0,
      without_embedding: 0,
    },
    {
      ...{ words: '', old: false, isOpen: false, editing: false, draft: null, problem: null, event: null },
      embeddingFailed: false,
    },
  );
}
