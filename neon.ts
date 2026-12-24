// Read only by the Neon CLI, never by the Worker: new development branches delete themselves after a week.
import { defineConfig } from '@neon/config/v1';

export default defineConfig({
  auth: false,
  branch: (branch) => (branch.isDefault || branch.exists ? {} : { ttl: '7d' }),
});
