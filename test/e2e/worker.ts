// Test-only entry point: the real Worker, with GitHub and the MCP client's metadata document faked.
// The deployed Worker (src/index.ts) has no switch that can redirect sign-in or the database elsewhere.
import type { Env } from '../../src/config';
import worker from '../../src/index';
import { DATABASE_HOST } from '../support/database-url';
import { fakeAi } from '../support/fake-ai';
import { FakeGitHub } from '../support/fake-github';
import { OWNER_ID } from '../support/secrets';

const CLIENT_ID = 'https://client.example/e2e.json';
const CLIENT_DOCUMENT = {
  client_id: CLIENT_ID,
  client_name: 'e2e',
  redirect_uris: ['http://localhost/callback'],
  grant_types: ['authorization_code', 'refresh_token'],
  response_types: ['code'],
  token_endpoint_auth_method: 'none',
};

/** Set by run.ts when the database is local. Without it, Neon and Workers AI are the real ones. */
interface LocalDatabase {
  FAKE_NEON_URL?: string;
}

let fakeNeonUrl = '';
const github = new FakeGitHub();
const realFetch = globalThis.fetch;
globalThis.fetch = (async (input: RequestInfo, init?: RequestInit) => {
  const request = new Request(input, init);
  if (request.url === CLIENT_ID) return Response.json(CLIENT_DOCUMENT);
  if (new URL(request.url).hostname === DATABASE_HOST) return realFetch(new Request(fakeNeonUrl, request));
  return FakeGitHub.handles(new URL(request.url)) ? github.fetch(request) : realFetch(request);
}) as typeof fetch;

export default {
  fetch(request, env, ctx) {
    const url = new URL(request.url);
    // Plays the user approving on GitHub.
    if (url.pathname === '/__github') {
      return Response.redirect(github.authorize(url.searchParams.get('to') ?? '', OWNER_ID));
    }
    if (!env.FAKE_NEON_URL) return worker.fetch(request, env, ctx);
    fakeNeonUrl = env.FAKE_NEON_URL;
    return worker.fetch(request, { ...env, AI: fakeAi as unknown as Ai }, ctx);
  },
} satisfies ExportedHandler<Env & LocalDatabase>;
