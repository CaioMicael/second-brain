// Test-only entry point: the real Worker, with calls to GitHub answered by the fake one.
// The deployed Worker (src/index.ts) has no switch that can redirect sign-in elsewhere.
import worker from '../../src/index';
import { FakeGitHub } from '../support/fake-github';
import { OWNER_ID } from '../support/secrets';

const github = new FakeGitHub();
const realFetch = globalThis.fetch;
globalThis.fetch = ((input: RequestInfo, init?: RequestInit) => {
  const request = new Request(input, init);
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
