// Adds to rewrites.json what is missing: three other ways to search for each question, like the ones Claude sends to
// search_memory. The model sees only the questions, never the data or the expected answers.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import * as z from 'zod/v4';
import { withAi } from '../ai.ts';
import { HOLDOUT, QUESTIONS } from './questions.ts';

const MODEL = '@cf/openai/gpt-oss-120b';
const PROMPT = `Você vai pesquisar na memória pessoal de Helena, uma ceramista que tem um ateliê. A busca combina
palavras e sentido. Para cada pergunta, escreva exatamente 3 consultas curtas em português (2 a 6 palavras), com
palavras diferentes entre si: sinônimos, termos concretos que a anotação poderia usar e um termo mais geral.
Não responda às perguntas. Devolva só um JSON no formato {"ID": ["consulta", "consulta", "consulta"]}.`;

const Rewrites = z.record(z.string(), z.array(z.string().min(2).max(200)).length(3));
const Answer = z.object({
  output: z.array(
    z.object({ type: z.string(), content: z.array(z.object({ text: z.string() })).optional() }),
  ),
});

const file = join(import.meta.dirname, 'rewrites.json');
const known = existsSync(file) ? Rewrites.parse(JSON.parse(readFileSync(file, 'utf8'))) : {};
const questions = [...QUESTIONS, ...HOLDOUT].filter(({ id }) => !known[id]);
if (questions.length === 0) throw new Error('Every question already has rewrites');

const answer = await withAi((run) =>
  run(MODEL, {
    instructions: PROMPT,
    input: questions.map(({ id, text }) => `${id}: ${text}`).join('\n'),
  }),
);
const message = Answer.parse(answer).output.find(({ type }) => type === 'message');
const text = message?.content?.[0]?.text ?? '';
const rewrites = Rewrites.parse(JSON.parse(text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1)));
const missing = questions.filter(({ id }) => !rewrites[id]).map(({ id }) => id);
if (missing.length > 0) throw new Error(`No rewrites for ${missing.join(', ')}`);
writeFileSync(file, `${JSON.stringify({ ...known, ...rewrites }, null, 2)}\n`);
console.log(`Wrote rewrites for ${questions.length} questions, using ${MODEL}`);
