// End-to-end check: `wrangler dev` plus the official MCP client doing discovery, sign-in with a client
// metadata document (CIMD), PKCE, consent and tool calls over real HTTP, once per protocol generation. What it proposes
// is approved on the review page and then searched for.
//   npm run test:e2e             Postgres in this process, fake embeddings
//   npm run test:e2e -- --neon   the Neon development branch and the real Workers AI
import assert from 'node:assert/strict';
import { type ChildProcess, spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer as createHttpServer } from 'node:http';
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

import { connectOwner, ownerTarget, roleFile } from '../../db/connect.ts';
import { removeTestRows } from '../../db/seed.ts';
import { openTestDatabase } from '../support/database.ts';
import { databaseUrl } from '../support/database-url.ts';
import { fakeNeon } from '../support/fake-neon.ts';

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

/** Opens addresses like a browser: keeps the cookies and says where a form comes from. */
function newBrowser() {
  const cookies = new Map<string, string>();
  return async (url: string, form?: URLSearchParams) => {
    const headers = new Headers({
      cookie: [...cookies].map(([name, value]) => `${name}=${value}`).join('; '),
    });
    if (form) headers.set('origin', new URL(url).origin);
    const init = form ? { method: 'POST', body: form } : {};
    const response = await fetch(url, { ...init, headers, redirect: 'manual' });
    for (const line of response.headers.getSetCookie()) {
      const [name = '', value = ''] = line.split(';')[0]?.split(/=(.*)/s) ?? [];
      cookies.set(name, value);
    }
    return response;
  };
}

/** Plays the user on GitHub, given the response that leads there. Returns the response of the callback. */
async function passGitHub(open: ReturnType<typeof newBrowser>, origin: string, response: Response) {
  const location = response.headers.get('location') ?? '';
  assert(location.startsWith('https://github.com/login/oauth/authorize?'));
  const fromGitHub = await open(`${origin}/__github?to=${encodeURIComponent(location)}`);
  return open(fromGitHub.headers.get('location') ?? '');
}

/** Follows the sign-in like a browser: consent page, GitHub, back to the client. Returns the callback's query. */
async function approve(authorizationUrl: URL, propose: boolean): Promise<URLSearchParams> {
  const origin = authorizationUrl.origin;
  const open = newBrowser();
  const page = await (await open(authorizationUrl.href)).text();
  const handle = /name="handle" value="([^"]+)"/.exec(page)?.[1];
  assert(handle, 'the consent page has a handle');
  const form = new URLSearchParams({ handle, decision: 'approve' });
  if (propose) form.set('propose', 'yes');
  const done = await passGitHub(open, origin, await open(`${origin}/authorize`, form));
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

interface Backend {
  /** Arguments that connect wrangler to the database. */
  args: string[];
  asOwner(sql: string): Promise<Record<string, unknown>[]>;
  close(): Promise<unknown>;
}

async function localBackend(): Promise<Backend> {
  const database = await openTestDatabase();
  const server = createHttpServer(async (request, response) => {
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(chunk);
    const answer = await fakeNeon(
      database,
      new Request('http://localhost/sql', {
        method: 'POST',
        headers: { 'neon-connection-string': String(request.headers['neon-connection-string']) },
        body: Buffer.concat(chunks),
      }),
    );
    response.writeHead(answer.status, { 'content-type': 'application/json' }).end(await answer.text());
  }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  assert(address && typeof address === 'object');
  return {
    args: [
      ...['--var', `FAKE_NEON_URL:http://127.0.0.1:${address.port}/sql`],
      ...['--var', `MCP_DATABASE_URL:${databaseUrl('brain_mcp')}`],
      ...['--var', `REVIEW_DATABASE_URL:${databaseUrl('brain_review')}`],
    ],
    asOwner: async (sql) => (await database.as('owner', [sql])).rows,
    close: async () => {
      server.close();
      await database.close();
    },
  };
}

async function neonBackend(): Promise<Backend> {
  // Refuses production.
  const owner = await connectOwner();
  const { branch } = ownerTarget();
  return {
    args: [
      ...['--env', 'neon'],
      ...['--env-file', roleFile('brain_mcp', branch), '--env-file', roleFile('brain_review', branch)],
    ],
    asOwner: async (sql) => (await owner.query(sql)).rows,
    close: async () => {
      await removeTestRows(owner);
      await owner.close();
    },
  };
}

const PROPOSAL = {
  title: 'Teste e2e',
  text: 'Uma proposta fictícia sobre um zepelim.',
  key: 'zepelim',
  kind: 'decision',
  quote: 'anota o zepelim',
};

/** Signs in to the review page. The result presses buttons there: the one with this value, in the form for this address. */
async function openReview(origin: string) {
  const open = newBrowser();
  assert.equal((await open(`${origin}/`)).status, 401);
  assert.equal((await passGitHub(open, origin, await open(`${origin}/login`))).status, 200);
  const see = async (path: string) => {
    const response = await open(origin + path);
    assert.equal(response.status, 200);
    return response.text();
  };
  /** Returns the page that comes after the redirect. */
  const press = async (page: string, address: string, action = '') => {
    const inside = page.split(`action="${address}"`)[1]?.split('</form>')[0] ?? '';
    const form = new URLSearchParams({ action });
    for (const [, name = '', value = ''] of inside.matchAll(
      /type="hidden" name="([^"]+)" value="([^"]*)"/g,
    )) {
      form.append(name, value);
    }
    const response = await open(origin + address, form);
    assert.equal(response.status, 303);
    return see(response.headers.get('location') ?? '');
  };
  return { see, press };
}

async function scenario(origin: string, mode: 'legacy' | { pin: string }, backend: Backend): Promise<void> {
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
  assert.deepEqual(tools.map((tool) => tool.name).sort(), ['propose_memory', 'read_memory', 'search_memory']);

  const search = async (queries: string[]) => {
    const result = await client.callTool({ name: 'search_memory', arguments: { queries } });
    return result.structuredContent as { mode: string; results: { id: string; key: string }[] };
  };
  // The first question has no word in common with the answer.
  const byMeaning = await search(['por que largou a profissão', 'demissão']);
  assert.equal(byMeaning.mode, 'hybrid');
  assert(byMeaning.results.some(({ key }) => key === 'carreira_anterior'));

  const byWords = await search(['forno eletrico', 'decisao forno']);
  const found = byWords.results.find(({ key }) => key === 'forno_principal');
  assert(found);
  const memory = await client.callTool({ name: 'read_memory', arguments: { id: found.id } });
  assert.match(JSON.stringify(memory.structuredContent), /80 litros/);

  // Read-only so far: proposing makes the client ask the user for the extra scope.
  const proposal = { name: 'propose_memory', arguments: PROPOSAL };
  await signIn(client.callTool(proposal), transport, true);
  const saved = await client.callTool(proposal);
  const { id, status } = saved.structuredContent as { id: string; status: string };
  assert.equal(status, 'pending');
  assert.deepEqual(await backend.asOwner(`SELECT title, status FROM brain.fact WHERE id = '${id}'`), [
    { title: PROPOSAL.title, status: 'proposed' },
  ]);

  const waiting = await search(['zepelim', 'teste e2e']);
  assert(!waiting.results.some((result) => result.id === id));
  assert((await client.callTool({ name: 'read_memory', arguments: { id } })).isError);

  const review = await openReview(origin.replace('localhost', '127.0.0.1'));
  /** Alone, or in the place of the fact that has the subject. */
  const approveIt = async () => {
    const page = await review.see(`/?p=${id}`);
    return review.press(page, `/proposals/${id}`, page.includes('value="replace"') ? 'replace' : 'approve');
  };
  const done = await approveIt();
  await review.press(done, '/undo');
  assert(!(await search(['zepelim'])).results.some((result) => result.id === id));
  await approveIt();
  const approved = await search(['zepelim']);
  // Only one: in the second round it replaced the first.
  assert.deepEqual(
    approved.results.filter(({ key }) => key === 'zepelim').map((result) => result.id),
    [id],
  );
  // The page answers before the embedding is ready.
  const model = `SELECT embedding_model FROM brain.passage WHERE fact_id = '${id}'`;
  let [passage] = await backend.asOwner(model);
  for (let attempt = 0; attempt < 20 && !passage?.embedding_model; attempt++) {
    await new Promise((done) => setTimeout(done, 250));
    [passage] = await backend.asOwner(model);
  }
  assert.deepEqual(passage, { embedding_model: '@cf/baai/bge-m3' });
  assert(!(await client.callTool({ name: 'read_memory', arguments: { id } })).isError);
  console.log(`ok  protocol ${client.getNegotiatedProtocolVersion()}`);
  await client.close();
}

const backend = await (process.argv.includes('--neon') ? neonBackend() : localBackend());
const port = await freePort();
const state = mkdtempSync(join(tmpdir(), 'second-brain-e2e-'));
const wrangler = spawn(
  process.execPath,
  [
    join(ROOT, 'node_modules/wrangler/bin/wrangler.js'),
    'dev',
    ...['--config', join(ROOT, 'test/e2e/wrangler.jsonc')],
    ...['--port', String(port), '--persist-to', state],
    ...backend.args,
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
  await scenario(origin, { pin: '2026-07-28' }, backend);
  await scenario(origin, 'legacy', backend);
} catch (error) {
  console.error(output);
  throw error;
} finally {
  stop(wrangler);
  await once(wrangler, 'exit').catch(() => {});
  await backend.close();
  rmSync(state, { recursive: true, force: true, maxRetries: 5 });
}
