// Measures the search on the development branch: words only, meaning only, and both, with and without the
// rewrites. The results of each question go to dist/eval.json.
//   npm run eval                 the questions used to choose how the search works
//   npm run eval -- --holdout    the ones kept apart
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { neon } from '@neondatabase/serverless';
import type { Query } from '../../src/database.ts';
import { EMBEDDING_MODEL, embed } from '../../src/embeddings.ts';
import { type SearchHit, searchMemory } from '../../src/search.ts';
import { withAi } from '../ai.ts';
import { roleUrl } from '../connect.ts';
import { HOLDOUT, QUESTIONS, type Question } from './questions.ts';

const rewrites: Record<string, string[]> = JSON.parse(
  readFileSync(join(import.meta.dirname, 'rewrites.json'), 'utf8'),
);
// Through the same driver and role as the Worker, so hidden facts stay hidden here too.
const sql = neon(roleUrl('brain_mcp'));
const query: Query = async <Row>(text: string, params: unknown[]) => (await sql.query(text, params)) as Row[];

const questions = process.argv.includes('--holdout') ? HOLDOUT : QUESTIONS;
const versions = questions.map(({ id, text }) => [text, ...(rewrites[id] ?? [])]);
const vectors = await withAi((run) => embed(run, versions.flat()));

interface Mode {
  name: string;
  words: boolean;
  meaning: boolean;
  /** How many versions of the question are sent: 1, or 4 with the rewrites. */
  versions: 1 | 4;
}
const MODES: Mode[] = ([1, 4] as const).flatMap((versions) => [
  { name: 'words', words: true, meaning: false, versions },
  { name: 'meaning', words: false, meaning: true, versions },
  { name: 'hybrid', words: true, meaning: true, versions },
]);

async function run(mode: Mode, index: number): Promise<SearchHit[]> {
  const queries = (versions[index] ?? []).slice(0, mode.versions);
  const start = index * 4;
  return searchMemory(query, {
    // An empty text matches no word, which leaves only the meaning.
    queries: mode.words ? queries : queries.map(() => ''),
    embeddings: mode.meaning ? vectors.slice(start, start + mode.versions) : null,
    embeddingModel: EMBEDDING_MODEL,
    limit: 10,
    // Leaves no trace in the usage records.
    client: null,
  });
}

/** Position of the first right answer (1 is the top), or null. */
const firstRight = ({ expected }: Question, found: string[]) => {
  const index = found.findIndex((key) => expected.includes(key));
  return index < 0 ? null : index + 1;
};

const details: Record<string, unknown>[] = [];
const table: Record<string, Record<string, string>> = {};
for (const mode of MODES) {
  const label = `${mode.name}, ${mode.versions === 1 ? '1 query' : '4 queries'}`;
  const scores = await Promise.all(
    questions.map(async (question, index) => {
      const found = (await run(mode, index)).map(({ key }) => key);
      const top5 = question.expected.filter((key) => found.slice(0, 5).includes(key)).length;
      const position = firstRight(question, found);
      details.push({ mode: label, id: question.id, position, found: found.slice(0, 5) });
      return { type: question.type, position, recall: top5 / question.expected.length };
    }),
  );
  const answerable = scores.filter(({ type }) => type !== 'unanswerable');
  const hits = (type?: string) => {
    const group = answerable.filter((score) => !type || score.type === type);
    return `${group.filter(({ position }) => position && position <= 5).length}/${group.length}`;
  };
  const mean = (values: number[]) => (values.reduce((a, b) => a + b, 0) / values.length).toFixed(2);
  table[label] = {
    'top 5': hits(),
    'same words': hits('same_words'),
    paraphrase: hits('paraphrase'),
    broad: hits('broad'),
    'recall@5': mean(answerable.map(({ recall }) => recall)),
    'top 1': `${answerable.filter(({ position }) => position === 1).length}/${answerable.length}`,
    MRR: mean(answerable.map(({ position }) => (position ? 1 / position : 0))),
  };
}
console.table(table);
const folder = join(import.meta.dirname, '../../dist');
mkdirSync(folder, { recursive: true });
writeFileSync(join(folder, 'eval.json'), JSON.stringify(details, null, 1));
