import { databaseUrl } from './database-url.ts';

export const OWNER_ID = 1001;

const SIGN_IN = {
  GITHUB_CLIENT_ID: 'test-client-id',
  GITHUB_CLIENT_SECRET: 'test-client-secret',
  ALLOWED_GITHUB_USER_ID: String(OWNER_ID),
};

export const TEST_SECRETS = { ...SIGN_IN, MCP_DATABASE_URL: databaseUrl('brain_mcp') };

/** The review page is another Worker, with secrets of its own. */
export const REVIEW_SECRETS = {
  ...SIGN_IN,
  GITHUB_CLIENT_SECRET: 'another-client-secret',
  REVIEW_DATABASE_URL: databaseUrl('brain_review'),
};
