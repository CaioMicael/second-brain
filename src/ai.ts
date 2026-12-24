import { embed } from './embeddings';
import { log } from './log';

const TIMEOUT_MS = 4_000;

/** One vector per text, or null when Workers AI fails or takes too long: its free quota is per day. */
export async function tryEmbed(ai: Ai, texts: string[]): Promise<string[] | null> {
  const signal = AbortSignal.timeout(TIMEOUT_MS);
  // The binding is not known to always stop at the signal, so do not wait for it either.
  const timeout = new Promise<never>((_, reject) => {
    signal.addEventListener('abort', () => reject(signal.reason));
  });
  try {
    const run = embed((model, input, options) => ai.run(model, input, options), texts, signal);
    return await Promise.race([run, timeout]);
  } catch (error) {
    const { name, message } = error as Error;
    // Cloudflare starts the message with a number, and 3036 means that the daily free quota is gone:
    // https://developers.cloudflare.com/workers-ai/platform/errors/
    log('embedding_failed', { reason: name, code: /^(\d{4}):/.exec(message)?.[1] });
    return null;
  }
}
