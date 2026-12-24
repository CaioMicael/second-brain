# second-brain

A small remote [MCP](https://modelcontextprotocol.io) server that lets Claude search a personal memory and
suggest new entries, from any device. Nothing becomes a memory until its owner approves it, on a page that Claude cannot
reach.

**Status: phase 1, still fictional data only.** Memories live in Postgres (Neon) and are searched by words and by
meaning, and proposals are decided on the review page. The daily backup is written and tested, but no real data goes in
before it runs every day and one of its copies has been restored.

- [docs/phase-1.md](docs/phase-1.md): the database, the review page, the backup, how well the search works, CPU and
  latency.
- [docs/phase-0.md](docs/phase-0.md): the first test on the phone, and when to stop.

## How it works

```mermaid
flowchart LR
  C[Claude app] -- "MCP + access token" --> W[MCP Worker]
  C -. "sign-in: consent page" .-> W
  W -- "the question, as vectors" --> A[Workers AI: bge-m3]
  W -- "as brain_mcp: reads what is approved, adds proposals" --> P[(Neon Postgres)]
  W --- O[(KV: grants, token hashes)]
  B[Owner's browser] -- "session cookie" --> R[Review Worker]
  R -- "as brain_review: approves, rejects, replaces" --> P
  R -- "approved texts, as vectors" --> A
  W & R -. "who is this?" .-> G[GitHub]
  P -- "as brain_backup: reads everything, once a day" --> J[GitHub Actions: copies, restores, compares, encrypts]
  J -- "a file that only the owner can open" --> S[(Backblaze B2)]
```

| Tool | Scope | What it does |
|---|---|---|
| `search_memory` | `memory:read` | Takes the question in 1 to 4 versions and returns the closest memories. |
| `read_memory` | `memory:read` | Returns one memory in full, with the sources that support or contradict it. |
| `propose_memory` | `memory:propose` | Stores a **pending** proposal. No tool can read it back. |

There is deliberately no tool to approve a proposal: if the model could approve, so could a prompt injection. The
database makes sure of it. The MCP Worker logs in with a role that has no permission to approve, change or delete a
fact, so a bug in the code cannot do it either.

The **review page** is another Worker, with its own address, GitHub app and database role. It shows one proposal at a
time, with two big buttons, and a decision can be undone for a day. When there is already a fact about the same subject,
it shows both, with the words that changed: replace one with the other, keep both, or reject. When part of the text is
hidden or uses look-alike letters or signs, it says so and the main button becomes the one that rejects. Several
proposals can be rejected at once, but never approved. Approved facts can be corrected, taken out of use and brought
back.

The **backup** runs every day from a private repository, with the program in `backup/`. It copies the database with
`pg_dump`, restores the copy in memory and compares every table with the original. Only then it encrypts the copy with
[age](https://age-encryption.org) for two keys that the owner keeps, uploads it with a key that cannot read or delete, and
gives a signal. When the signal does not come, [Healthchecks.io](https://healthchecks.io) sends an e-mail.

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
npm run build       # bundle both Workers without publishing
```

None of these needs an account: the database is [PGlite](https://pglite.dev), Postgres compiled to WebAssembly, with the
same migrations. To use a real one, install the [Neon CLI](https://neon.com/docs/reference/neon-cli), link a project and
create a development branch that shares nothing with production ([why](docs/phase-1.md#development-branches)):

```sh
neon branches create --name dev --schema-only --no-secrets
neon roles reset-password neondb_owner --branch dev     # prints the new password: clear the screen afterwards
neon checkout dev
```

Then, on that branch:

```sh
npm run db:migrate
npm run db:password -- brain_mcp        # lets the role log in; the address goes to a file that git ignores
npm run db:password -- brain_review
npm run db:password -- brain_backup
npm run db:seed && npm run db:embed     # fictional data; needs `npx wrangler login`
npm run test:neon                       # the permission tests, with real logins
npm run test:backup                     # a whole backup; needs pg_dump 18, in PATH or in the variable PG_DUMP
npm run test:e2e -- --neon              # propose, approve on the page and search, with Neon and Workers AI
npm run eval                            # search quality
npm run test:mutations                  # local: removes each protection of the database and expects a test to fail
```

The `db:` scripts say which branch they are on and refuse `production` without `-- --production`.

To run it against the real GitHub, copy `.dev.vars.example` to `.dev.vars`, fill it in and use `npm run dev`. For the
review page, do the same with `.dev.vars.review.example` and `npm run dev:review`.
To publish your own copy, follow [docs/deploy.pt-BR.md](docs/deploy.pt-BR.md), and
[docs/backup.pt-BR.md](docs/backup.pt-BR.md) for the backup (both in Portuguese).

## Security model

- **One user.** Only the numeric GitHub ID in `ALLOWED_GITHUB_USER_ID` can finish signing in to either Worker. It is
  checked again on every call, and an app's login that no longer matches is revoked when it tries to renew. If the ID is
  missing or malformed, nobody gets in.
- **Sign-in.** GitHub OAuth with PKCE and no scopes. The GitHub token is used once and never stored.
- **Consent.** Each sign-in shows the app's verified domain and where access goes. The name the app gives itself is
  cleaned, cut short and marked as not verified. The page runs no scripts, and the form works once, in the browser
  that opened it.
- **No open registration.** Apps identify themselves with a
  [Client ID Metadata Document](https://modelcontextprotocol.io/specification/2026-07-28/basic/authorization/client-registration)
  (CIMD), so an anonymous caller cannot register clients. The library only keeps a copy of a valid document, up to
  5 KB, for 24 hours.
- **Database.** Three roles besides the owner, which the Workers refuse to use. `brain_mcp` reads only what is approved,
  current and not restricted, and only adds proposals. `brain_review` decides about facts, but cannot create one, see a
  restricted one, approve a proposal that expired or delete anything that was approved. `brain_backup` reads everything and changes nothing. Row level
  security, column privileges and constraints enforce it. [The tests](test/db/access.test.ts) try to get around them, and
  [another script](test/db/mutations.ts) removes them one by one to see whether a test notices.
- **What the owner sees is what gets stored.** The text of a proposal may come from a tricked model. The review page
  shows it as text, never as markup or links, and marks what does not show, what reorders the text, the letters of other
  alphabets and the ones that do not belong in an address. The subject, which Claude gets too, is always in sight. A
  text with hidden parts can only be approved after the owner sees it without them. A form does not carry the text, only
  the version that was on the screen: if the proposal, or the fact it replaces, is not that one anymore, nothing
  happens. [A test](test/review.test.ts) draws many odd texts and compares the screen with what was stored.
- **Requests to the review page.** No scripts at all. A decision needs a POST from the page's own origin, the session's
  form token and a `SameSite=Strict` cookie. The session lasts an hour, and the page cannot be framed or cached.
- **Tokens.** Bound to this server's URL. Access lasts one hour; a login ends after 30 days without use.
- **Logs.** Event, tool, status, timing and client name. Never queries, memory text, tokens or e-mail. Cloudflare's
  own per-request logs are off. The text of each search is kept only in the database, in a table that the MCP role can
  write but not read.
- **Backup.** The private keys never leave the owner, so neither GitHub nor Backblaze can open a stored copy. The robot
  prints no text, amount or address, writes nothing readable to the disk, and refuses a B2 key that can do more than
  upload. Its workflow has no pull request trigger and fixes every action and the program itself by commit.
- **Who sees the text.** Neon stores it, GitHub has it in memory while the backup runs, Cloudflare runs both Workers,
  Workers AI receives the questions and the approved texts to turn them into vectors, and Anthropic receives what the
  tools return. Anything marked as restricted is never sent to the last two, and a source that backs a restricted fact
  becomes restricted with it.
- **Prompt injection.** The descriptions of the tools tell Claude that a memory is data and not instructions. That is
  advice, not a barrier: the barriers are the review before anything becomes a memory, and a role that cannot approve.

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
- **A session of the review page cannot be ended from the server** before its hour is over, except by changing the GitHub
  secret or the allowed ID, which ends all of them. Signing out deletes the cookie.
- **A correction does not keep the earlier text**, so it cannot be undone, and neither can the approval from then on. A
  replacement keeps it.
- **Undoing works for a day**, and only until the proposal expires. Later, a rejected proposal stays in the database until
  the day it would have expired, but the page does not show it.
- **What the owner takes out of a proposal stays in the database for a day or two**, so that the decision can be undone,
  and in the encrypted copies for as long as they last.
- The review page handles facts. Documents and projects still come from the scripts of the owner.
- **The password of the backup reads everything**, restricted facts included, and it is a secret on GitHub. Whoever takes
  over that account can read the memory, but not delete the copies.
- **A deleted fact stays in the encrypted copies** for up to 90 days, unless the owner deletes them.
- **What Postgres lets any role do.** With SQL of its own, any of these roles could change its own password, lift its time
  limit and create large objects. None of the programs runs SQL that it receives, and none of this reveals or changes a
  memory. Taking it away was tried on Neon and has no effect.
- The first search after 5 idle minutes takes about a second more, because Neon's free plan suspends the database.

## License

[MIT](LICENSE)
