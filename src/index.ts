import {
  GrantType,
  insufficientScope,
  OAuthError,
  OAuthProvider,
  type OAuthResourceContext,
} from '@cloudflare/workers-oauth-provider';
import { type AuthorizeEnv, handleAuthorization } from './authorize';
import { type AuthProps, type Env, loadConfig, SCOPES } from './config';
import { warmUpDatabase } from './database';
import { log } from './log';
import { handleMcp, warmUpMcp } from './mcp';
import { logStorageError, markFailures, StorageError } from './storage';

const MCP_PATH = '/mcp';
const RESOURCE_METADATA_PATH = '/.well-known/oauth-protected-resource';
const DAY = 24 * 60 * 60;

function createProvider(origin: string): OAuthProvider<Env> {
  return new OAuthProvider<Env>({
    apiRoute: MCP_PATH,
    apiHandler: {
      fetch: (request, env, ctx) => serveMcp(request, env, ctx as OAuthResourceContext<AuthProps>),
    },
    defaultHandler: { fetch: (request, env) => handleAuthorization(request, env as AuthorizeEnv) },
    authorizeEndpoint: '/authorize',
    tokenEndpoint: '/oauth/token',
    // No dynamic registration: it would let anyone write up to 1 MB per request to storage. Claude
    // identifies itself with a metadata document (CIMD), which needs no registration.
    clientIdMetadataDocumentEnabled: true,
    resourceMetadata: {
      resource: `${origin}${MCP_PATH}`,
      authorization_servers: [origin],
      resource_name: 'Second Brain',
    },
    requiredScopes: [SCOPES.read],
    scopesSupported: Object.values(SCOPES),
    // One hour limits a leaked token without spending the free KV writes on refreshes; the login
    // itself lasts while it is used at least once every 30 days.
    accessTokenTTL: 60 * 60,
    refreshTokenTTL: 30 * DAY,
    refreshTokenIdleTTL: 30 * DAY,
    tokenExchangeCallback: ({ grantType, clientId, props, env }) => {
      const config = loadConfig(env);
      if (!config || (props as AuthProps).githubUserId !== config.allowedUserId) {
        // The library revokes the grant and its tokens when it gets this code.
        throw new OAuthError('invalid_grant', {
          description: 'This account is not allowed here',
          internal: { category: 'sign-in', reason: 'account_not_allowed' },
        });
      }
      const refreshed = grantType === GrantType.REFRESH_TOKEN;
      log(refreshed ? 'token_refreshed' : 'token_issued', { client_id: clientId });
    },
    onError: ({ status, code, internal }) => {
      log('oauth_error', { status, code, reason: `${internal.category}/${internal.reason}` });
    },
  });
}

async function serveMcp(request: Request, env: Env, ctx: OAuthResourceContext<AuthProps>): Promise<Response> {
  // Checked on every call, so changing the allowed ID stops tokens already issued. They are only
  // revoked for good when the client tries to renew them; see tokenExchangeCallback.
  const config = loadConfig(env);
  if (!config || ctx.props.githubUserId !== config.allowedUserId) {
    log('mcp_denied', { reason: config ? 'account_not_allowed' : 'not_configured' });
    return new Response('Forbidden', { status: 403 });
  }
  if (!ctx.auth.scope.includes(SCOPES.read)) return insufficientScope(ctx.auth, [SCOPES.read]);
  return handleMcp(request, env, ctx.auth);
}

// The public URL comes from the request, so the repository does not need to know the account's
// workers.dev name. Cloudflare only routes this Worker's own hostnames here.
const providers = new Map<string, OAuthProvider<Env>>();

function providerFor(origin: string): OAuthProvider<Env> {
  const provider = providers.get(origin) ?? createProvider(origin);
  providers.set(origin, provider);
  return provider;
}

// Compile the usual path now instead of during the first request; see warmUpMcp(). For the OAuth library,
// a public document is enough: it needs no token and writes no log.
const warmUps: Promise<unknown>[] = [
  warmUpMcp(),
  warmUpDatabase(),
  createProvider('https://startup.invalid').fetch(
    new Request(`https://startup.invalid${RESOURCE_METADATA_PATH}${MCP_PATH}`),
    {} as Env,
    { waitUntil() {}, passThroughOnException() {}, props: {} } as unknown as ExecutionContext,
  ),
];
// They cannot finish at startup (see warmUpMcp), and nothing depends on them. The database one always fails.
for (const warmUp of warmUps) warmUp.catch(() => {});

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (url.pathname === '/health') return Response.json({ status: 'ok' });
    if (url.protocol !== 'https:' && !['localhost', '127.0.0.1'].includes(url.hostname)) {
      return new Response('HTTPS required', { status: 400 });
    }

    // RFC 9728 puts this document under /mcp, where the library serves it. One user reported that
    // claude.ai only accepted a similar server after it was also served at the root. The cause was not
    // confirmed, but the copy is harmless: https://github.com/anthropics/claude-ai-mcp/issues/1277
    const target =
      url.pathname === RESOURCE_METADATA_PATH
        ? new Request(new URL(RESOURCE_METADATA_PATH + MCP_PATH, url), request)
        : request;

    // The provider adds its helpers to `env`; a copy keeps them tied to this origin.
    const providerEnv = { ...env, OAUTH_KV: markFailures(env.OAUTH_KV) };
    let response: Response;
    try {
      response = await providerFor(url.origin).fetch(target, providerEnv, ctx);
    } catch (error) {
      if (!(error instanceof StorageError)) throw error;
      logStorageError(error, url.pathname.startsWith(MCP_PATH) ? MCP_PATH : url.pathname);
      return Response.json(
        { error: 'temporarily_unavailable', error_description: 'Storage is unavailable, try again later' },
        { status: 503, headers: { 'Cache-Control': 'no-store', 'Retry-After': '60' } },
      );
    }

    if (response.status === 401 && url.pathname === MCP_PATH) {
      log('unauthorized', {
        reason: request.headers.has('authorization') ? 'token_rejected' : 'no_token',
        user_agent: request.headers.get('user-agent') ?? undefined,
      });
    }
    return response;
  },
} satisfies ExportedHandler<Env>;
