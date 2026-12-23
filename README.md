# second-brain

A small remote [MCP](https://modelcontextprotocol.io) server that lets Claude search a personal memory and
suggest new entries, from any device.

**Status: phase 0, fictional data only.** There is no database, no embeddings and no review page yet. This
phase exists to answer three questions before building more:

1. Do the tools of a personal connector show up and work in the Claude mobile app? **Yes** (2026-12-22).
2. How often does it ask to reconnect? Still being measured.
3. Does MCP plus OAuth fit in the Cloudflare Workers free plan (10 ms of CPU per request)? The first version used
   about 20 ms and no call failed. The current one does the heavy part at startup and is still to be measured.

[docs/phase-0.md](docs/phase-0.md) has the measurements and the stop criteria.

## How it works

```mermaid
flowchart LR
  C[Claude app] -- "MCP + access token" --> W[One Worker]
  C -. "sign-in: consent page" .-> W
  W -. "who is this?" .-> G[GitHub]
  W -- search_memory --> M[Fictional notes in the bundle]
  W -- propose_memory --> P[(KV: pending proposals)]
  W --- O[(KV: grants, token hashes)]
```

| Tool | Scope | What it does |
|---|---|---|
| `search_memory` | `memory:read` | Runs 1 to 4 keyword queries over eight invented notes, ignoring accents. Read-only. |
| `propose_memory` | `memory:propose` | Stores a **pending** proposal for 30 days. It never shows up in searches. |

There is deliberately no tool to approve a proposal: if the model could approve, so could a prompt injection.

The server is stateless and answers MCP 2026-07-28 and the older `initialize` clients at the same `/mcp` URL.
It uses the official [TypeScript SDK](https://github.com/modelcontextprotocol/typescript-sdk) and
[`workers-oauth-provider`](https://github.com/cloudflare/workers-oauth-provider).

## Run and test

Needs Node 24.

```sh
npm ci
npm run check       # lint and format
npm run typecheck
npm test            # in the Workers runtime, with GitHub simulated
npm run test:e2e    # wrangler dev + the official MCP client, new and old protocol
npm run build       # bundle without publishing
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
- **Tokens.** Bound to this server's URL. Access lasts one hour; a login ends after 30 days without use.
- **Logs.** Event, tool, status, timing and client name. Never queries, memory text, tokens or e-mail. Cloudflare's
  own per-request logs are off.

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
- Search matches words, not meaning.
- Pending proposals can only be read with `wrangler kv`.

## License

[MIT](LICENSE)
