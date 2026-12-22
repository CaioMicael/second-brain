import { MEMORIES, type Memory } from './memories';

export interface SearchHit {
  id: string;
  title: string;
  snippet: string;
  date: string;
  source: string;
}

const SNIPPET_LENGTH = 180;
const MIN_PREFIX_LENGTH = 4;
const TITLE_WEIGHT = 2;
const STOPWORDS = new Set(
  'a as o os um uma de da das do dos e em na nas no nos com para por que se ao aos ou the of and'.split(' '),
);

/** Lowercase without accents. For NFC Portuguese text it keeps the length, so offsets still match. */
const fold = (text: string) => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

const words = (text: string) => fold(text).match(/[\p{L}\p{N}]+/gu) ?? [];

const INDEX = MEMORIES.map((memory) => ({
  memory,
  title: words(memory.title),
  text: words(memory.text),
}));

/** Runs every query, keeps each memory's best score, and returns the top matches. Plain word matching. */
export function searchMemories(queries: readonly string[], limit: number): SearchHit[] {
  const parsed = queries.map((query) => words(query).filter((word) => !STOPWORDS.has(word)));
  return INDEX.map((entry) => ({
    memory: entry.memory,
    score: Math.max(...parsed.map((terms) => score(entry, terms))),
  }))
    .filter(({ score }) => score > 0)
    .sort((a, b) => b.score - a.score || b.memory.date.localeCompare(a.memory.date))
    .slice(0, limit)
    .map(({ memory }) => toHit(memory, parsed.flat()));
}

/** Average over the query's terms, so a long query does not win just by being long. */
function score(entry: (typeof INDEX)[number], terms: readonly string[]): number {
  if (terms.length === 0) return 0;
  const total = terms.reduce((sum, term) => {
    if (entry.title.some((word) => matches(word, term))) return sum + TITLE_WEIGHT;
    return entry.text.some((word) => matches(word, term)) ? sum + 1 : sum;
  }, 0);
  return total / terms.length;
}

/** Same word, or one is the start of the other ("projeto" and "projetos"). */
function matches(word: string, term: string): boolean {
  if (word === term) return true;
  if (Math.min(word.length, term.length) < MIN_PREFIX_LENGTH) return false;
  return word.startsWith(term) || term.startsWith(word);
}

function toHit({ id, title, text, date, source }: Memory, terms: readonly string[]): SearchHit {
  return { id, title, snippet: snippet(text, terms), date, source };
}

/** A window of the text around the first matching term. */
function snippet(text: string, terms: readonly string[]): string {
  if (text.length <= SNIPPET_LENGTH) return text;
  const folded = fold(text);
  const found = terms.map((term) => folded.indexOf(term)).filter((index) => index >= 0);
  const first = found.length > 0 ? Math.min(...found) : 0;
  const start = Math.max(0, Math.min(first - 40, text.length - SNIPPET_LENGTH));
  const end = start + SNIPPET_LENGTH;
  return `${start > 0 ? '…' : ''}${text.slice(start, end).trim()}${end < text.length ? '…' : ''}`;
}
