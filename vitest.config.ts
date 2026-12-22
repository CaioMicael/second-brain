import { cloudflareTest } from '@cloudflare/vitest-plugin';
import { defineConfig } from 'vitest/config';
import { TEST_SECRETS } from './test/support/secrets.ts';

export default defineConfig({
  plugins: [
    cloudflareTest({
      wrangler: { configPath: './wrangler.jsonc' },
      // Overrides whatever a local .dev.vars contains.
      miniflare: { bindings: TEST_SECRETS },
    }),
  ],
  test: { include: ['test/**/*.test.ts'] },
});
