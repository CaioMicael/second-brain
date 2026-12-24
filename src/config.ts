/** Who may sign in. Both Workers have these secrets, with a GitHub OAuth App each. */
interface SignInSecrets {
  // Optional because the first deploy happens before they are set; see loadConfig().
  GITHUB_CLIENT_ID?: string;
  GITHUB_CLIENT_SECRET?: string;
  ALLOWED_GITHUB_USER_ID?: string;
}

export interface Env extends SignInSecrets {
  OAUTH_KV: KVNamespace;
  /** Workers AI, for the embeddings. */
  AI: Ai;
  /** Connection string of the brain_mcp role, never the database owner's; see checkDatabaseUrl(). */
  MCP_DATABASE_URL?: string;
}

/** The review page, a Worker of its own. */
export interface ReviewEnv extends SignInSecrets {
  AI: Ai;
  /** Connection string of the brain_review role. The MCP server must never have it. */
  REVIEW_DATABASE_URL?: string;
}

export interface Config {
  githubClientId: string;
  githubClientSecret: string;
  /** Numeric GitHub account ID. Logins can be renamed and re-registered by someone else; IDs cannot. */
  allowedUserId: string;
}

/** What the authorization flow stores (encrypted) with each grant and the MCP handler reads back. */
export interface AuthProps {
  githubUserId: string;
}

export const SCOPES = {
  read: 'memory:read',
  propose: 'memory:propose',
  offline: 'offline_access',
} as const;

/** Returns null unless everything is set and well-formed. Callers must refuse access on null. */
export function loadConfig(env: SignInSecrets): Config | null {
  const { GITHUB_CLIENT_ID, GITHUB_CLIENT_SECRET, ALLOWED_GITHUB_USER_ID } = env;
  if (!GITHUB_CLIENT_ID || !GITHUB_CLIENT_SECRET) return null;
  if (!ALLOWED_GITHUB_USER_ID || !/^[1-9]\d*$/.test(ALLOWED_GITHUB_USER_ID)) return null;
  return {
    githubClientId: GITHUB_CLIENT_ID,
    githubClientSecret: GITHUB_CLIENT_SECRET,
    allowedUserId: ALLOWED_GITHUB_USER_ID,
  };
}

/** Browsers reach a Worker over HTTPS. Only `wrangler dev` may do without. */
export const isPrivateConnection = ({ protocol, hostname }: URL) =>
  protocol === 'https:' || ['localhost', '127.0.0.1'].includes(hostname);
