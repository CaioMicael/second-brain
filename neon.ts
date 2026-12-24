// Read only by the Neon CLI, never by the Worker.
import { defineConfig } from '@neon/config/v1';

export default defineConfig({
  auth: false,
  // The file that the scripts in db/ read. Otherwise the CLI picks one, depending on which exist.
  envFiles: ['.env.local'],
  // A new branch copies the data and the passwords of its parent. "dev" is a separate root that has only
  // fictional data, so nothing from production ever reaches a development branch. See docs/phase-1.md.
  branch: (branch) => (branch.isDefault || branch.exists ? {} : { parent: 'dev', ttl: '7d' }),
});
