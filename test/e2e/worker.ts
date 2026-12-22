// Test-only entry point: the real Worker, with GitHub and the MCP client's metadata document faked.
// The deployed Worker (src/index.ts) has no switch that can redirect sign-in elsewhere.
import worker from '../../src/index';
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

const github = new FakeGitHub();
const realFetch = globalThis.fetch;
globalThis.fetch = (async (input: RequestInfo, init?: RequestInit) => {
  const request = new Request(input, init);
  if (request.url === CLIENT_ID) return Response.json(CLIENT_DOCUMENT);
  return FakeGitHub.handles(new URL(request.url)) ? github.fetch(request) : realFetch(request);
}) as typeof fetch;

export default {
  fetch(request, env, ctx) {
    const url = new URL(request.url);
    // Plays the user approving on GitHub.
    if (url.pathname === '/__github') {
      return Response.redirect(github.authorize(url.searchParams.get('to') ?? '', OWNER_ID));
    }
    return worker.fetch(request, env, ctx);
  },
} satisfies ExportedHandler<Parameters<typeof worker.fetch>[1]>;
