/**
 * Stands in for the embedding model. Each group of words below is one meaning and gets its own dimension, so
 * texts about the same thing are close even without a word in common. Real quality is measured by `npm run eval`.
 */
const MEANINGS = [
  ['contadora', 'contabilidade', 'demissão', 'profissão', 'largou'],
  ['forno', 'queima', 'fornada'],
  ['amendoim', 'alérgica', 'comida', 'alimentar'],
  ['natação', 'piscina', 'esporte'],
  ['zepelim', 'dirigível'],
];

export function fakeEmbedding(text: string): number[] {
  const words = new Set(text.toLowerCase().match(/\p{L}+/gu));
  const vector = new Array<number>(1024).fill(0);
  // Keeps the vector from being all zeros, which has no direction.
  vector[1023] = 0.1;
  MEANINGS.forEach((group, index) => {
    vector[index] = group.filter((word) => words.has(word)).length;
  });
  return vector;
}

export const fakeAi = {
  run: async (_model: string, { text }: { text: string[] }) => ({ data: text.map(fakeEmbedding) }),
};
