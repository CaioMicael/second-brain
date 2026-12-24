import type { Config } from './config';

const TIMEOUT_MS = 8_000;

/** A secret for one sign-in, and the hash of it that goes to GitHub first (PKCE). */
export async function createPkce(): Promise<{ codeVerifier: string; codeChallenge: string }> {
  const codeVerifier = base64Url(crypto.getRandomValues(new Uint8Array(32)));
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(codeVerifier));
  return { codeVerifier, codeChallenge: base64Url(new Uint8Array(digest)) };
}

const base64Url = (bytes: Uint8Array) =>
  btoa(String.fromCharCode(...bytes))
    .replaceAll('+', '-')
    .replaceAll('/', '_')
    .replaceAll('=', '');

/** Where to send the browser to sign in. No `scope`: the public profile is enough to read the account ID. */
export function githubAuthorizeUrl(
  config: Config,
  options: { redirectUri: string; state: string; codeChallenge: string },
): string {
  const url = new URL('https://github.com/login/oauth/authorize');
  url.search = new URLSearchParams({
    client_id: config.githubClientId,
    redirect_uri: options.redirectUri,
    state: options.state,
    code_challenge: options.codeChallenge,
    code_challenge_method: 'S256',
    allow_signup: 'false',
  }).toString();
  return url.toString();
}

/**
 * Exchanges the code and returns the numeric account ID, or null if GitHub did not confirm one.
 * The GitHub token lives only inside this function.
 */
export async function fetchGitHubUserId(
  config: Config,
  options: { code: string; codeVerifier: string; redirectUri: string },
): Promise<string | null> {
  const tokenResponse = await fetch('https://github.com/login/oauth/access_token', {
    method: 'POST',
    headers: { Accept: 'application/json' },
    body: new URLSearchParams({
      client_id: config.githubClientId,
      client_secret: config.githubClientSecret,
      code: options.code,
      code_verifier: options.codeVerifier,
      redirect_uri: options.redirectUri,
    }),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!tokenResponse.ok) return null;
  // GitHub reports a bad code as 200 with an `error` field, so check for the token itself.
  const { access_token: token } = await tokenResponse.json<{ access_token?: unknown }>();
  if (typeof token !== 'string') return null;

  const userResponse = await fetch('https://api.github.com/user', {
    headers: {
      Accept: 'application/vnd.github+json',
      Authorization: `Bearer ${token}`,
      'User-Agent': 'second-brain',
    },
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!userResponse.ok) return null;
  const { id } = await userResponse.json<{ id?: unknown }>();
  return Number.isSafeInteger(id) ? String(id) : null;
}
