import { databaseUrl } from './database-url.ts';

export const OWNER_ID = 1001;

export const TEST_SECRETS = {
  GITHUB_CLIENT_ID: 'test-client-id',
  GITHUB_CLIENT_SECRET: 'test-client-secret',
  ALLOWED_GITHUB_USER_ID: String(OWNER_ID),
  MCP_DATABASE_URL: databaseUrl('brain_mcp'),
};
