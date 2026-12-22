// End-to-end check: `wrangler dev` plus the official MCP client doing discovery, sign-in with a client
// metadata document (CIMD), PKCE, consent and tool calls over real HTTP, once per protocol generation.
import assert from 'node:assert/strict';
import { type ChildProcess, spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import {
  Client,
  type OAuthClientInformationMixed,
  type OAuthClientProvider,
  type OAuthDiscoveryState,
  type OAuthTokens,
  StreamableHTTPClientTransport,
  UnauthorizedError,
} from '@modelcontextprotocol/client';

const ROOT = resolve(import.meta.dirname, '../..');
const REDIRECT = 'http://localhost:3118/callback';

async function freePort(): Promise<number> {
  const server = createServer().listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  server.close();
  assert(address && typeof address === 'object');
  return address.port;
}

/** wrangler starts workerd as a child, so the whole tree has to go. */
function stop(child: ChildProcess): void {
  if (!child.pid) return;
  if (process.platform === 'win32') spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F']);
  else process.kill(-child.pid, 'SIGKILL');
}

async function waitUntilHealthy(origin: string, child: ChildProcess): Promise<void> {
  for (let attempt = 0; attempt < 150; attempt++) {
    if (child.exitCode !== null) throw new Error(`wrangler dev exited with ${child.exitCode}`);
    const ok = await fetch(`${origin}/health`).then(
      (response) => response.ok,
      () => false,
    );
    if (ok) return;
    await new Promise((done) => setTimeout(done, 200));
  }
  throw new Error('wrangler dev did not become healthy');
}

/** Follows the sign-in like a browser: consent page, GitHub, back to the client. Returns the callback's query. */
async function approve(authorizationUrl: URL, propose: boolean): Promise<URLSearchParams> {
  const origin = authorizationUrl.origin;
  const cookies = new Map<string, string>();
  const open = async (url: string, init: RequestInit = {}) => {
    const cookie = [...cookies].map(([name, value]) => `${name}=${value}`).join('; ');
    const response = await fetch(url, { ...init, headers: { cookie }, redirect: 'manual' });
    for (const line of response.headers.getSetCookie()) {
      const [name = '', value = ''] = line.split(';')[0]?.split(/=(.*)/s) ?? [];
      cookies.set(name, value);
    }
    return response;
  };

  const page = await (await open(authorizationUrl.href)).text();
  const handle = /name="handle" value="([^"]+)"/.exec(page)?.[1];
  assert(handle, 'the consent page has a handle');
  const form = new URLSearchParams({ handle, decision: 'approve' });
  if (propose) form.set('propose', 'yes');
  const toGitHub = await open(`${origin}/authorize`, { method: 'POST', body: form });
  const location = toGitHub.headers.get('location') ?? '';
  assert(location.startsWith('https://github.com/login/oauth/authorize?'));
  const fromGitHub = await open(`${origin}/__github?to=${encodeURIComponent(location)}`);
  const done = await open(fromGitHub.headers.get('location') ?? '');
  const result = new URL(done.headers.get('location') ?? '').searchParams;
  assert(result.has('code'), 'the client receives an authorization code');
  return result;
}

/** Keeps the client's OAuth state in memory. */
class MemoryProvider implements OAuthClientProvider {
  authorizationUrl?: URL;
  #client?: OAuthClientInformationMixed;
  #tokens?: OAuthTokens;
  #discovery?: OAuthDiscoveryState;
  #verifier = '';

  // Served by the fake in worker.ts. Without it the client would try dynamic registration and fail.
  readonly clientMetadataUrl = 'https://client.example/e2e.json';
  readonly redirectUrl = REDIRECT;
  readonly clientMetadata = {
    client_name: 'e2e',
    redirect_uris: [REDIRECT],
    token_endpoint_auth_method: 'none',
  };

  clientInformation() {
    return this.#client;
  }
  saveClientInformation(client: OAuthClientInformationMixed) {
    this.#client = client;
  }
  tokens() {
    return this.#tokens;
  }
  saveTokens(tokens: OAuthTokens) {
    this.#tokens = tokens;
  }
  discoveryState() {
    return this.#discovery;
  }
  saveDiscoveryState(state: OAuthDiscoveryState) {
    this.#discovery = state;
  }
  codeVerifier() {
    return this.#verifier;
  }
  saveCodeVerifier(verifier: string) {
    this.#verifier = verifier;
  }
  redirectToAuthorization(url: URL) {
    this.authorizationUrl = url;
  }
}

async function scenario(origin: string, mode: 'legacy' | { pin: string }): Promise<void> {
  const provider = new MemoryProvider();
  const newTransport = () =>
    new StreamableHTTPClientTransport(new URL(`${origin}/mcp`), { authProvider: provider });
  const newClient = () => new Client({ name: 'e2e', version: '1.0.0' }, { versionNegotiation: { mode } });

  const signIn = async (
    attempt: Promise<unknown>,
    transport: StreamableHTTPClientTransport,
    propose: boolean,
  ) => {
    await assert.rejects(attempt, UnauthorizedError);
    assert(provider.authorizationUrl);
    await transport.finishAuth(await approve(provider.authorizationUrl, propose));
  };

  const first = newTransport();
  await signIn(newClient().connect(first), first, false);

  const client = newClient();
  const transport = newTransport();
  await client.connect(transport);
  const { tools } = await client.listTools();
  assert.deepEqual(tools.map((tool) => tool.name).sort(), ['propose_memory', 'search_memory']);

  const search = await client.callTool({
    name: 'search_memory',
    arguments: { queries: ['forno eletrico', 'loja'] },
  });
  assert.match(JSON.stringify(search.structuredContent), /mem-002/);

  // Read-only so far: proposing makes the client ask the user for the extra scope.
  const proposal = {
    name: 'propose_memory',
    arguments: { title: 'Teste e2e', text: 'Uma proposta fictícia de teste.' },
  };
  await signIn(client.callTool(proposal), transport, true);
  const saved = await client.callTool(proposal);
  assert.equal((saved.structuredContent as { status: string }).status, 'pending');

  const after = await client.callTool({ name: 'search_memory', arguments: { queries: ['fictícia e2e'] } });
  assert.deepEqual(after.structuredContent, { results: [] });
  console.log(`ok  protocol ${client.getNegotiatedProtocolVersion()}`);
  await client.close();
}

const port = await freePort();
const state = mkdtempSync(join(tmpdir(), 'second-brain-e2e-'));
const wrangler = spawn(
  process.execPath,
  [
    join(ROOT, 'node_modules/wrangler/bin/wrangler.js'),
    'dev',
    ...['--config', join(ROOT, 'test/e2e/wrangler.jsonc')],
    ...['--port', String(port), '--persist-to', state],
  ],
  {
    detached: process.platform !== 'win32',
    env: { ...process.env, WRANGLER_HIDE_BANNER: 'true', WRANGLER_SEND_METRICS: 'false' },
    stdio: ['ignore', 'pipe', 'pipe'],
  },
);
let output = '';
for (const stream of [wrangler.stdout, wrangler.stderr]) {
  stream.on('data', (chunk: Buffer) => {
    output += chunk;
  });
}

try {
  const origin = `http://localhost:${port}`;
  await waitUntilHealthy(origin, wrangler);
  await scenario(origin, { pin: '2026-07-28' });
  await scenario(origin, 'legacy');
} catch (error) {
  console.error(output);
  throw error;
} finally {
  stop(wrangler);
  await once(wrangler, 'exit').catch(() => {});
  rmSync(state, { recursive: true, force: true, maxRetries: 5 });
}
