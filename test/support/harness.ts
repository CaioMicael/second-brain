import { createExecutionContext, waitOnExecutionContext } from 'cloudflare:test';
import { env as testEnv } from 'cloudflare:workers';
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { neon } from '@neondatabase/serverless';
import { afterEach, beforeAll, beforeEach, vi } from 'vitest';
import type { Env } from '../../src/config';
import worker from '../../src/index';
import { DATABASE_HOST, databaseUrl } from './database-url';
import { fakeAi } from './fake-ai';
import { FakeGitHub } from './fake-github';
import { OWNER_ID } from './secrets';

export const ORIGIN = 'https://brain.example.com';
export const MCP_URL = `${ORIGIN}/mcp`;
export const CLIENT_REDIRECT = 'https://claude.ai/api/mcp/auth_callback';

/** Client ID Metadata Documents served by the mocked fetch below, by URL. */
const clientDocuments = new Map<string, Record<string, unknown>>();

/** Publishes a client's metadata document and returns its URL, which is also its client ID. */
export function publishClient(
  metadata: Record<string, unknown> = {},
  clientId = `https://client.example/${crypto.randomUUID()}.json`,
): string {
  clientDocuments.set(clientId, {
    client_id: clientId,
    client_name: 'Test client',
    redirect_uris: [CLIENT_REDIRECT],
    grant_types: ['authorization_code', 'refresh_token'],
    response_types: ['code'],
    token_endpoint_auth_method: 'none',
    ...metadata,
  });
  return clientId;
}

// The same fields as the documents Claude and Claude Code publish at these URLs.
export const CLAUDE = publishClient(
  { client_name: 'Claude' },
  'https://claude.ai/oauth/mcp-oauth-client-metadata',
);
export const CLAUDE_CODE = publishClient(
  { client_name: 'Claude Code', redirect_uris: ['http://localhost/callback', 'http://127.0.0.1/callback'] },
  'https://claude.ai/oauth/claude-code-client-metadata',
);

const { FAKE_NEON, ...bindings } = testEnv as unknown as Env & { FAKE_NEON: Fetcher };
export const env: Env = { ...bindings, AI: fakeAi as unknown as Ai };
export const github = new FakeGitHub();
export let logs: string[] = [];

// The first request creates the database, which can take longer than a test may.
beforeAll(async () => {
  await FAKE_NEON.fetch('https://api.neon.test/sql', {
    method: 'POST',
    headers: { 'neon-connection-string': databaseUrl('owner') },
    body: JSON.stringify({ query: 'SELECT 1' }),
  });
}, 60_000);

beforeEach(() => {
  logs = [];
  vi.spyOn(console, 'log').mockImplementation((line: string) => void logs.push(line));
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    const request = new Request(input as RequestInfo, init as RequestInit);
    if (new URL(request.url).hostname === DATABASE_HOST) return FAKE_NEON.fetch(request);
    if (FakeGitHub.handles(new URL(request.url))) return github.fetch(request);
    const document = clientDocuments.get(request.url);
    if (document) return Response.json(document);
    throw new Error(`Unexpected outbound request: ${request.url}`);
  });
});

afterEach(() => vi.restoreAllMocks());

/** Looks at the database directly, past what the server can see. */
export const asOwner = (sql: string, params: unknown[] = []) => neon(databaseUrl('owner')).query(sql, params);

export const events = (name: string) =>
  logs.map((line) => JSON.parse(line) as Record<string, unknown>).filter(({ event }) => event === name);

export async function call(url: string | Request, init?: RequestInit, overrides: Partial<Env> = {}) {
  const ctx = createExecutionContext();
  const response = await worker.fetch(
    new Request(url, init) as Parameters<typeof worker.fetch>[0],
    { ...env, ...overrides },
    ctx,
  );
  await waitOnExecutionContext(ctx);
  return response;
}

/** Keeps cookies like a browser would, so binding to the browser can be tested. */
export class Browser {
  readonly #cookies = new Map<string, string>();

  constructor(
    private readonly overrides: Partial<Env> = {},
    private readonly send: typeof call = call,
  ) {}

  async open(url: string, init: RequestInit = {}): Promise<Response> {
    const headers = new Headers(init.headers);
    headers.set('cookie', [...this.#cookies].map(([name, value]) => `${name}=${value}`).join('; '));
    const response = await this.send(url, { ...init, headers, redirect: 'manual' }, this.overrides);
    for (const cookie of response.headers.getSetCookie()) {
      const [pair = ''] = cookie.split(';');
      const separator = pair.indexOf('=');
      const name = pair.slice(0, separator);
      if (/max-age=0/i.test(cookie)) this.#cookies.delete(name);
      else this.#cookies.set(name, pair.slice(separator + 1));
    }
    return response;
  }

  submit(fields: Record<string, string>): Promise<Response> {
    return this.open(`${ORIGIN}/authorize`, { method: 'POST', body: new URLSearchParams(fields) });
  }
}

const VERIFIER = 'test-verifier-test-verifier-test-verifier-test';

async function challenge(): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(VERIFIER));
  return btoa(String.fromCharCode(...new Uint8Array(digest)))
    .replaceAll('+', '-')
    .replaceAll('/', '_')
    .replaceAll('=', '');
}

export async function authorizeUrl(clientId: string, params: Record<string, string> = {}): Promise<string> {
  const url = new URL('/authorize', ORIGIN);
  url.search = new URLSearchParams({
    response_type: 'code',
    client_id: clientId,
    redirect_uri: CLIENT_REDIRECT,
    code_challenge: await challenge(),
    code_challenge_method: 'S256',
    state: 'client-state',
    scope: 'memory:read',
    resource: MCP_URL,
    ...params,
  }).toString();
  return url.toString();
}

export const handleIn = (page: string) => /name="handle" value="([^"]+)"/.exec(page)?.[1] ?? '';

/** Consent and GitHub sign-in, up to the redirect back to the MCP client. */
export async function signIn(
  clientId: string,
  options: { githubId?: number; propose?: boolean; browser?: Browser; redirectUri?: string } = {},
): Promise<URL> {
  const {
    githubId = OWNER_ID,
    propose = false,
    browser = new Browser(),
    redirectUri = CLIENT_REDIRECT,
  } = options;
  const url = await authorizeUrl(clientId, { redirect_uri: redirectUri });
  const page = await (await browser.open(url)).text();
  const approved = await browser.submit({
    handle: handleIn(page),
    decision: 'approve',
    ...(propose ? { propose: 'yes' } : {}),
  });
  const callback = github.authorize(approved.headers.get('location') ?? '', githubId);
  const done = await browser.open(callback);
  return new URL(done.headers.get('location') ?? '');
}

export interface Tokens {
  access_token: string;
  refresh_token: string;
  scope: string;
  expires_in: number;
}

export const requestToken = (fields: Record<string, string>, overrides: Partial<Env> = {}) =>
  call(`${ORIGIN}/oauth/token`, { method: 'POST', body: new URLSearchParams(fields) }, overrides);

export const codeFields = (redirect: URL, clientId: string, redirectUri = CLIENT_REDIRECT) => ({
  grant_type: 'authorization_code',
  code: redirect.searchParams.get('code') ?? '',
  client_id: clientId,
  redirect_uri: redirectUri,
  code_verifier: VERIFIER,
  resource: MCP_URL,
});

export async function getTokens(
  options: { propose?: boolean; clientId?: string; redirectUri?: string } = {},
): Promise<Tokens & { clientId: string }> {
  const clientId = options.clientId ?? publishClient();
  const redirect = await signIn(clientId, options);
  const response = await requestToken(codeFields(redirect, clientId, options.redirectUri));
  if (!response.ok) throw new Error(`Token request failed: ${await response.text()}`);
  return { ...(await response.json<Tokens>()), clientId };
}

export type Era = 'legacy' | 'modern';

/** A real SDK client, wired straight to the Worker. */
export async function connect(accessToken: string, era: Era = 'modern'): Promise<Client> {
  const client = new Client(
    { name: 'vitest', version: '1.2.3' },
    { versionNegotiation: { mode: era === 'modern' ? { pin: '2026-07-28' } : 'legacy' } },
  );
  await client.connect(
    new StreamableHTTPClientTransport(new URL(MCP_URL), {
      fetch: (url, init) => call(String(url), init as RequestInit),
      requestInit: { headers: { authorization: `Bearer ${accessToken}` } },
    }),
  );
  return client;
}
