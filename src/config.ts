export interface Env {
  OAUTH_KV: KVNamespace;
  PROPOSALS: KVNamespace;
  // Secrets. Optional because the first deploy happens before they are set; see loadConfig().
  GITHUB_CLIENT_ID?: string;
  GITHUB_CLIENT_SECRET?: string;
  ALLOWED_GITHUB_USER_ID?: string;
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
export function loadConfig(env: Env): Config | null {
  const { GITHUB_CLIENT_ID, GITHUB_CLIENT_SECRET, ALLOWED_GITHUB_USER_ID } = env;
  if (!GITHUB_CLIENT_ID || !GITHUB_CLIENT_SECRET) return null;
  if (!ALLOWED_GITHUB_USER_ID || !/^[1-9]\d*$/.test(ALLOWED_GITHUB_USER_ID)) return null;
  return {
    githubClientId: GITHUB_CLIENT_ID,
    githubClientSecret: GITHUB_CLIENT_SECRET,
    allowedUserId: ALLOWED_GITHUB_USER_ID,
  };
}
