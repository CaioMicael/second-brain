import { join } from 'node:path';
import { getPlatformProxy } from 'wrangler';

type RunAi = (model: string, input: Record<string, unknown>) => Promise<unknown>;

/** Runs `work` with Workers AI, using the account that `wrangler login` signed in to. */
export async function withAi<T>(work: (run: RunAi) => Promise<T>): Promise<T> {
  const proxy = await getPlatformProxy<{ AI: { run: RunAi } }>({
    configPath: join(import.meta.dirname, 'wrangler.jsonc'),
    persist: false,
  });
  try {
    return await work((model, input) => proxy.env.AI.run(model, input));
  } finally {
    await proxy.dispose();
  }
}
