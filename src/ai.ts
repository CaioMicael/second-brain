import { embed } from './embeddings';
import { log } from './log';

const TIMEOUT_MS = 4_000;

/**
 * Failures that any other text would find too: a time out, a request that was aborted, the free quota of the day and no
 * capacity. Cloudflare starts the message with the number: https://developers.cloudflare.com/workers-ai/platform/errors/
 */
const FOR_ANY_TEXT = ['3007', '3008', '3036', '3040'];

export type Embedded =
  | { vectors: string[] }
  /** Whether it may work with other texts. */
  | { vectors: null; tryOthers: boolean };

/** One vector per text, or null when Workers AI fails or takes too long: its free quota is per day. */
export const tryEmbed = async (ai: Ai, texts: string[]) => (await embedOrSay(ai, texts)).vectors;

export async function embedOrSay(ai: Ai, texts: string[]): Promise<Embedded> {
  const signal = AbortSignal.timeout(TIMEOUT_MS);
  // The binding is not known to always stop at the signal, so do not wait for it either.
  const timeout = new Promise<never>((_, reject) => {
    signal.addEventListener('abort', () => reject(signal.reason));
  });
  try {
    const run = embed((model, input, options) => ai.run(model, input, options), texts, signal);
    return { vectors: await Promise.race([run, timeout]) };
  } catch (error) {
    const { name, message } = error as Error;
    const code = /^(\d{4}):/.exec(message)?.[1];
    log('embedding_failed', { reason: name, code });
    return { vectors: null, tryOthers: !signal.aborted && !(code && FOR_ANY_TEXT.includes(code)) };
  }
}
