/** Stored next to each embedding: vectors of different models cannot be compared. */
export const EMBEDDING_MODEL = '@cf/baai/bge-m3';
const DIMENSIONS = 1024;

/** Workers AI, or anything that runs a model like it. */
export type RunAi = (
  model: typeof EMBEDDING_MODEL,
  input: { text: string[] },
  options?: { signal?: AbortSignal },
) => Promise<unknown>;

/** Turns each text into a vector, in the format pgvector reads. */
export async function embed(run: RunAi, text: string[], signal?: AbortSignal): Promise<string[]> {
  const output = (await run(EMBEDDING_MODEL, { text }, { signal })) as { data?: number[][] };
  const { data } = output;
  if (data?.length !== text.length || data.some((vector) => vector.length !== DIMENSIONS)) {
    throw new Error('Unexpected answer from the embedding model');
  }
  // Six digits are as precise as the 32-bit numbers pgvector stores need, in half the bytes.
  return data.map((vector) => `[${vector.map((value) => value.toPrecision(6)).join(',')}]`);
}
