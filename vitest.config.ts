import { cloudflareTest } from '@cloudflare/vitest-plugin';
import { defineConfig } from 'vitest/config';
import { openTestDatabase, type TestDatabase } from './test/support/database.ts';
import { fakeNeon } from './test/support/fake-neon.ts';
import { TEST_SECRETS } from './test/support/secrets.ts';

// Otherwise Wrangler gives the Worker what is in .env.local: the address of the database owner.
process.env.CLOUDFLARE_LOAD_DEV_VARS_FROM_DOT_ENV = 'false';

// Lives in this process, outside the Workers runtime, and is shared by the Worker tests.
let database: Promise<TestDatabase> | undefined;

export default defineConfig({
  test: {
    projects: [
      {
        plugins: [
          cloudflareTest({
            wrangler: { configPath: './wrangler.jsonc' },
            // Workers AI only exists remotely. The tests use a fake.
            remoteBindings: false,
            // Overrides whatever a local .dev.vars contains.
            miniflare: {
              bindings: TEST_SECRETS,
              serviceBindings: {
                async FAKE_NEON(request: Request) {
                  database ??= openTestDatabase();
                  return fakeNeon(await database, request);
                },
              },
            },
          }),
        ],
        // The files share a database.
        test: { name: 'worker', include: ['test/*.test.ts'], fileParallelism: false },
      },
      {
        test: {
          name: 'database',
          include: ['test/db/*.test.ts'],
          // On Neon the files share a database too, and here PGlite takes a lot of memory.
          fileParallelism: false,
          // On Neon every statement is a round trip.
          testTimeout: 30_000,
        },
      },
      {
        test: {
          name: 'backup',
          include: ['test/backup/*.test.ts'],
          fileParallelism: false,
          // Each cycle restores a whole database.
          testTimeout: 60_000,
        },
      },
    ],
  },
});
