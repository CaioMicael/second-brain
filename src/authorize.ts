import {
  AuthorizationError,
  authorizationErrorRedirect,
  CimdFetchError,
  type OAuthHelpers,
} from '@cloudflare/workers-oauth-provider';
import { type Config, type Env, loadConfig, SCOPES } from './config';
import { fetchGitHubUserId, githubAuthorizeUrl } from './github';
import { log } from './log';
import { consentPage, errorPage, PAGE_CSP } from './pages';
import { logStorageError, StorageError } from './storage';

export type AuthorizeEnv = Env & { OAUTH_PROVIDER: OAuthHelpers };

/** The unprotected routes: consent page, sign-in with GitHub, and its callback. */
export async function handleAuthorization(request: Request, env: AuthorizeEnv): Promise<Response> {
  const { pathname } = new URL(request.url);
  const route = `${request.method} ${pathname}`;
  const handler = { 'GET /authorize': showConsent, 'POST /authorize': decide, 'GET /callback': finish }[
    route
  ];
  if (!handler) return new Response('Not found', { status: 404 });

  const config = loadConfig(env);
  if (!config) {
    log('authorize_failed', { reason: 'not_configured' });
    return html(errorPage('This server is not configured yet.'), 503);
  }

  try {
    return await handler(request, env.OAUTH_PROVIDER, config);
  } catch (error) {
    if (error instanceof AuthorizationError) {
      log('authorize_failed', { reason: error.code });
      // redirectTo exists only once the client and its redirect URI were validated.
      if (error.redirectTo) return redirect(error.redirectTo);
      return html(errorPage(error.description), 400);
    }
    if (error instanceof CimdFetchError) {
      log('authorize_failed', { reason: 'client_metadata_unavailable' });
      return html(errorPage('This app could not be verified.'), 400);
    }
    if (error instanceof StorageError) {
      logStorageError(error, pathname);
      return html(errorPage('Storage is unavailable right now. Please try again later.'), 503);
    }
    throw error;
  }
}

async function showConsent(request: Request, oauth: OAuthHelpers): Promise<Response> {
  const authRequest = await oauth.parseAuthRequest(request);
  const details = await oauth.describeConsent(authRequest);
  const { handle, headers } = await oauth.beginConsent(authRequest);
  log('authorize_started', { client_id: details.clientId, client_name: details.clientName });
  return html(consentPage(details, handle), 200, headers);
}

async function decide(request: Request, oauth: OAuthHelpers, config: Config): Promise<Response> {
  const form = await request.formData().catch(() => null);
  if (!form) {
    log('authorize_failed', { reason: 'invalid_form' });
    return html(errorPage('The form could not be read.'), 400);
  }
  const handle = String(form.get('handle'));

  if (form.get('decision') !== 'approve') {
    const denied = await oauth.denyConsent(request, handle);
    log('authorize_failed', { reason: 'denied_by_user', client_id: denied.request.clientId });
    return redirect(denied.redirectTo, denied.headers);
  }

  // The form only says yes or no to proposing, so it cannot ask for anything else.
  const scope: string[] = [SCOPES.read, SCOPES.offline];
  if (form.has('propose')) scope.push(SCOPES.propose);
  const approved = await oauth.approveConsent(request, handle, { scope });

  const codeVerifier = base64Url(crypto.getRandomValues(new Uint8Array(32)));
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(codeVerifier));
  const { state, headers } = await oauth.beginUpstream(approved.request, {
    data: { codeVerifier },
    headers: approved.headers,
  });
  const location = githubAuthorizeUrl(config, {
    redirectUri: callbackUrl(request),
    state,
    codeChallenge: base64Url(new Uint8Array(digest)),
  });
  return redirect(location, headers);
}

async function finish(request: Request, oauth: OAuthHelpers, config: Config): Promise<Response> {
  const params = new URL(request.url).searchParams;
  const upstream = await oauth.finishUpstream<{ codeVerifier: string }>(request);
  const { request: authRequest, headers } = upstream;
  const fail = (reason: string, code: 'access_denied' | 'server_error', description: string) => {
    log('authorize_failed', { reason, client_id: authRequest.clientId });
    return redirect(authorizationErrorRedirect(authRequest, code, description), headers);
  };

  const code = params.get('code');
  if (!code) return fail('github_denied', 'access_denied', 'GitHub sign-in was not completed');

  const githubUserId = await fetchGitHubUserId(config, {
    code,
    codeVerifier: upstream.data.codeVerifier,
    redirectUri: callbackUrl(request),
  }).catch(() => null);
  if (!githubUserId) return fail('github_error', 'server_error', 'GitHub did not confirm the account');
  if (githubUserId !== config.allowedUserId) {
    return fail('account_not_allowed', 'access_denied', 'This GitHub account is not allowed here');
  }

  const { redirectTo } = await oauth.completeAuthorization({
    request: authRequest,
    userId: githubUserId,
    metadata: {},
    scope: authRequest.scope,
    props: { githubUserId },
  });
  log('authorize_completed', { client_id: authRequest.clientId, scope: authRequest.scope.join(' ') });
  return redirect(redirectTo, headers);
}

const callbackUrl = (request: Request) => new URL('/callback', request.url).toString();

const base64Url = (bytes: Uint8Array) =>
  btoa(String.fromCharCode(...bytes))
    .replaceAll('+', '-')
    .replaceAll('/', '_')
    .replaceAll('=', '');

function redirect(location: string, headers = new Headers()): Response {
  headers.set('Location', location);
  headers.set('Cache-Control', 'no-store');
  headers.set('Referrer-Policy', 'no-referrer');
  return new Response(null, { status: 302, headers });
}

function html(body: string, status: number, headers = new Headers()): Response {
  headers.set('Content-Type', 'text/html; charset=utf-8');
  headers.set('Content-Security-Policy', PAGE_CSP);
  headers.set('Cache-Control', 'no-store');
  headers.set('Referrer-Policy', 'no-referrer');
  headers.set('X-Content-Type-Options', 'nosniff');
  return new Response(body, { status, headers });
}
