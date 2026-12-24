# second-brain

A small remote [MCP](https://modelcontextprotocol.io) server that lets Claude search a personal memory and
suggest new entries, from any device.

**Status: phase 1, still fictional data only.** Memories live in Postgres (Neon) and are searched by words and by
meaning. Proposals wait there for a review page that does not exist yet, and neither does the daily backup. No real data
goes in before both do.

- [docs/phase-1.md](docs/phase-1.md): the database, how well the search works, CPU and latency.
- [docs/phase-0.md](docs/phase-0.md): the first test on the phone, and when to stop.

## How it works

```mermaid
flowchart LR
  C[Claude app] -- "MCP + access token" --> W[One Worker]
  C -. "sign-in: consent page" .-> W
  W -. "who is this?" .-> G[GitHub]
  W -- "the question, as vectors" --> A[Workers AI: bge-m3]
  W -- "as brain_mcp: reads what is approved, adds proposals" --> P[(Neon Postgres)]
  W --- O[(KV: grants, token hashes)]
```

| Tool | Scope | What it does |
|---|---|---|
| `search_memory` | `memory:read` | Takes the question in 1 to 4 versions and returns the closest memories. |
| `read_memory` | `memory:read` | Returns one memory in full, with the sources that support or contradict it. |
| `propose_memory` | `memory:propose` | Stores a **pending** proposal. No tool can read it back. |

There is deliberately no tool to approve a proposal: if the model could approve, so could a prompt injection. The
database makes sure of it. The Worker logs in with a role that has no permission to approve, change or delete a fact, so
a bug in the code cannot do it either.

The server is stateless and answers MCP 2026-07-28 and the older `initialize` clients at the same `/mcp` URL.
Search is a single SQL query: full-text in Portuguese and [pgvector](https://github.com/pgvector/pgvector), merged by
reciprocal rank fusion. If Workers AI fails, it goes on by words only and tells Claude so.

It uses the official [TypeScript SDK](https://github.com/modelcontextprotocol/typescript-sdk) and
[`workers-oauth-provider`](https://github.com/cloudflare/workers-oauth-provider).

## Run and test

Needs Node 24.

```sh
npm ci
npm run check       # lint and format
npm run typecheck
npm test            # Worker and database, with GitHub, Workers AI and Neon simulated
npm run test:e2e    # wrangler dev + the official MCP client, new and old protocol
npm run build       # bundle without publishing
```

None of these needs an account: the database is [PGlite](https://pglite.dev), Postgres compiled to WebAssembly, with the
same migrations. To use a real one, install the [Neon CLI](https://neon.com/docs/reference/neon-cli), link a project and:

```sh
neon checkout dev --create              # a development branch, which deletes itself after 7 days
npm run db:migrate
npm run db:password -- brain_mcp        # lets the role log in; the address goes to a file that git ignores
npm run db:password -- brain_review
npm run db:seed && npm run db:embed     # fictional data; needs `npx wrangler login`
npm run test:neon                       # the permission tests, with real logins
npm run test:e2e -- --neon              # from the MCP client to Neon and Workers AI
npm run eval                            # search quality
```

To run it against the real GitHub, copy `.dev.vars.example` to `.dev.vars`, fill it in and use `npm run dev`.
To publish your own copy, follow [docs/deploy.pt-BR.md](docs/deploy.pt-BR.md) (in Portuguese).

## Security model

- **One user.** Only the numeric GitHub ID in `ALLOWED_GITHUB_USER_ID` can finish signing in. It is checked again
  on every call, and a login that no longer matches is revoked when it tries to renew. If the ID is missing or
  malformed, nobody gets in.
- **Sign-in.** GitHub OAuth with PKCE and no scopes. The GitHub token is used once and never stored.
- **Consent.** Each sign-in shows the app's verified domain and where access goes. The name the app gives itself is
  cleaned, cut short and marked as not verified. The page runs no scripts, and the form works once, in the browser
  that opened it.
- **No open registration.** Apps identify themselves with a
  [Client ID Metadata Document](https://modelcontextprotocol.io/specification/2026-07-28/basic/authorization/client-registration)
  (CIMD), so an anonymous caller cannot register clients. The library only keeps a copy of a valid document, up to
  5 KB, for 24 hours.
- **Database.** Two roles besides the owner, which the Worker refuses to use. `brain_mcp` reads only what is approved,
  current and not restricted, and only adds proposals. `brain_review` is for the future review page and starts without
  a login. Row level security, column privileges and constraints enforce it, and
  [the tests](test/db/access.test.ts) try to get around each one.
- **Tokens.** Bound to this server's URL. Access lasts one hour; a login ends after 30 days without use.
- **Logs.** Event, tool, status, timing and client name. Never queries, memory text, tokens or e-mail. Cloudflare's
  own per-request logs are off. The text of each search is kept only in the database, in a table that the MCP role can
  write but not read.
- **Who sees the text.** Neon stores it, Workers AI receives the questions and the approved texts to turn them into
  vectors, and Anthropic receives what the tools return. Anything marked as restricted is never sent to the last two.

## Known limits

- **Clients without CIMD cannot connect.** Claude and Claude Code support it. Clients that only know dynamic
  registration do not work here.
- **Anonymous traffic can use up the free KV quota** of 1,000 writes a day. Each visit to the consent page writes
  once or twice, before anyone signs in. When the quota is gone, new sign-ins **and token renewals** fail with a 503
  until 00:00 UTC, so a connected app stops working when its current token expires (one hour at most). There is no
  rate limit, because Cloudflare's docs do not say whether that feature is included in the free plan.
- The OAuth library writes its own warning, with the full client ID, when an app's metadata document cannot be
  fetched. It has no option to turn that off. The ID is a URL chosen by whoever made the request, not the owner's data.
- KV can take up to a minute to show a change in another region, which could make a refresh fail now and then.
- **Search always returns something.** It gives the closest memories even when none answers the question; Claude is told
  to check.
- **Pending proposals can only be read with SQL**, and expired ones are not deleted yet.
- The first search after 5 idle minutes takes about a second more, because Neon's free plan suspends the database.

## License

[MIT](LICENSE)
