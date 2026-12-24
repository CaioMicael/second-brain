import type { Config } from '../config';
import { createPkce, fetchGitHubUserId, githubAuthorizeUrl } from '../github';

// "__Host-" makes the browser refuse a cookie set by another host, including the MCP server's, which is next door.
const LOGIN_COOKIE = '__Host-login';
const SESSION_COOKIE = '__Host-session';
const LOGIN_SECONDS = 10 * 60;
/** Short, because nothing on the server can end a session earlier, except a new GitHub secret. */
const SESSION_SECONDS = 60 * 60;

interface Login {
  state: string;
  codeVerifier: string;
}
export interface Session {
  githubUserId: string;
  /** Goes in every form. A page of another site cannot read it. */
  formToken: string;
  /** When it started. */
  since: Date;
}

/** Where to go to sign in with GitHub, and the cookie that ties the answer to this browser. */
export async function startSignIn(config: Config, origin: string) {
  const { codeVerifier, codeChallenge } = await createPkce();
  const login: Login = { state: crypto.randomUUID(), codeVerifier };
  return {
    location: githubAuthorizeUrl(config, {
      redirectUri: `${origin}/callback`,
      state: login.state,
      codeChallenge,
    }),
    // Lax, because the browser comes back from GitHub, which is another site.
    cookie: await seal(config, LOGIN_COOKIE, login, LOGIN_SECONDS, 'Lax'),
  };
}

type SignInResult =
  { cookie: string } | { reason: 'no_login' | 'github_denied' | 'github_error' | 'account_not_allowed' };

/** Checks what came back from GitHub. Only the owner's account gets a session. */
export async function finishSignIn(config: Config, request: Request): Promise<SignInResult> {
  const { origin, searchParams } = new URL(request.url);
  const login = await unseal<Login>(config, LOGIN_COOKIE, request);
  if (!login || searchParams.get('state') !== login.state) return { reason: 'no_login' };
  const code = searchParams.get('code');
  if (!code) return { reason: 'github_denied' };
  const githubUserId = await fetchGitHubUserId(config, {
    code,
    codeVerifier: login.codeVerifier,
    redirectUri: `${origin}/callback`,
  }).catch(() => null);
  if (!githubUserId) return { reason: 'github_error' };
  if (githubUserId !== config.allowedUserId) return { reason: 'account_not_allowed' };
  const session: Omit<Session, 'since'> = { githubUserId, formToken: crypto.randomUUID() };
  return { cookie: await seal(config, SESSION_COOKIE, session, SESSION_SECONDS, 'Strict') };
}

/** Null unless this browser signed in less than an hour ago, with the account that is allowed right now. */
export async function readSession(config: Config, request: Request): Promise<Session | null> {
  const session = await unseal<Omit<Session, 'since'>>(config, SESSION_COOKIE, request);
  if (session?.githubUserId !== config.allowedUserId) return null;
  return { ...session, since: new Date(session.expires - SESSION_SECONDS * 1000) };
}

const attributes = 'Path=/; Secure; HttpOnly';
export const FORGET_LOGIN = `${LOGIN_COOKIE}=; ${attributes}; SameSite=Lax; Max-Age=0`;
export const FORGET_SESSION = `${SESSION_COOKIE}=; ${attributes}; SameSite=Strict; Max-Age=0`;

/**
 * Cookies hold the data itself, signed: there is no storage that someone who has not signed in could fill up. The
 * key is this app's GitHub secret, so there is no other one to create. Anyone can get a login cookie, but it cannot pass
 * for a session, because it has no account in it.
 */
async function seal(config: Config, name: string, data: object, seconds: number, sameSite: 'Lax' | 'Strict') {
  const content = btoa(JSON.stringify({ ...data, expires: Date.now() + seconds * 1000 }));
  const signature = await crypto.subtle.sign('HMAC', await signingKey(config), bytes(content));
  const value = `${content}.${btoa(String.fromCharCode(...new Uint8Array(signature)))}`;
  return `${name}=${value}; ${attributes}; SameSite=${sameSite}; Max-Age=${seconds}`;
}

async function unseal<Data>(
  config: Config,
  name: string,
  request: Request,
): Promise<(Data & { expires: number }) | null> {
  const cookies = (request.headers.get('cookie') ?? '').split('; ');
  const value = cookies.find((cookie) => cookie.startsWith(`${name}=`))?.slice(name.length + 1);
  const [content, signature] = value?.split('.') ?? [];
  if (!content || !signature) return null;
  try {
    const signed = Uint8Array.from(atob(signature), (char) => char.charCodeAt(0));
    const valid = await crypto.subtle.verify('HMAC', await signingKey(config), signed, bytes(content));
    if (!valid) return null;
    const data = JSON.parse(atob(content));
    return data.expires > Date.now() ? data : null;
  } catch {
    return null; // Not base64: someone made it up.
  }
}

const bytes = (text: string) => new TextEncoder().encode(text);
const signingKey = (config: Config) =>
  crypto.subtle.importKey('raw', bytes(config.githubClientSecret), { name: 'HMAC', hash: 'SHA-256' }, false, [
    'sign',
    'verify',
  ]);
