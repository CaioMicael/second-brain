# Phase 0: what to measure

Use the connector for about a week, mostly from the phone. This file is public: write down numbers and
behavior, not personal content.

## Before publishing (measured locally, 2026-12-22)

| What | Result | Free plan limit |
|---|---|---|
| Bundle | 1,011 KiB, 211 KiB compressed | 3 MB compressed |
| Startup | about 95 ms on a laptop | 1 s |
| CPU per call, warm Worker | about 2 to 3 ms on a laptop | 10 ms |
| CPU of the first call in a fresh Worker | not isolated; up to about 35 ms on a laptop, including the local KV simulator | 10 ms, with some tolerance |

These were estimates. The next section has the real numbers.

## CPU in production, first version (2026-12-22)

CPU time per request in ms, as reported by `wrangler tail`:

| Request | CPU (ms) |
|---|---|
| `/mcp`, signed in, from the Claude app, 13 calls | **median 20**, from 6 to 36; 12 of 13 over 10 |
| `GET /authorize` | 32 |
| `POST /authorize` | 7 |
| `/callback` | 11 |
| `/oauth/token` | 18 |
| Metadata documents | 1 to 6 |
| `/mcp` without a token (401) | 1 to 3 |

None of the 13 calls failed. Calls made one right after the other cost the same, which fits most of them reaching a fresh
Worker: on a laptop, only a fresh Worker costs this much.

## Where the CPU went, and the fix (2026-12-22)

Measured on a laptop in the real Workers runtime, one new Worker per sample, with KV replaced by memory and log
printing left out. Mean of 36 samples of one `search_memory` call, in ms:

| Step | Fresh, before | Fresh, after | Warm |
|---|---|---|---|
| OAuth library: routing, token check, decryption | 4.2 | 2.1 | 0.3 |
| MCP SDK: read and classify the request | 3.8 | 0.4 | 0.2 |
| Create the server and its two tools | 1.2 | 0.3 | 0.1 |
| MCP SDK: validate and call the tool | 3.7 | 0.3 | 0.2 |
| Search | 0.9 | 0.6 | 0.1 |
| MCP SDK: validate and send the result | 3.1 | 2.2 | 0.3 |
| The rest (origin check, log, reading the body) | 0.7 | 0.6 | 0.1 |
| **Total** | **17.6** | **6.4** | **1.1** |

The same work costs about 15 times more in a fresh Worker, because V8 compiles each function the first time it
runs. So the Worker now makes a few fixed calls to itself while it starts (`warmUpMcp` in `src/mcp.ts`), and that
compilation counts against the 1 s startup limit instead. Startup went from about 110 to 180 ms with the profiler on.

Median of a fresh Worker, in ms (24 samples each for `/mcp`, 12 for the others):

| Request | Before | After |
|---|---|---|
| `search_memory`, 2026-07-28 protocol | 17.5 | 6 |
| `search_memory`, older protocol | 16 | 6.5 |
| `tools/list` | 14 | 5 |
| `initialize` | 13 | 5 |
| Token renewal | 8 | 6 |

Minifying the bundle would save 1 to 2 ms more. It was left out to keep the deploy simple.

**Still to do:** repeat the production measurement with this version.

## Daily log

| Date | App (iOS, Android, web) | Tools listed? | Search worked? | Proposal worked? | Times asked to reconnect | Notes |
|---|---|---|---|---|---|---|
| 2026-12-22 | mobile app | yes, both | yes | yes | too early to tell | first day |
| | | | | | | |
| | | | | | | |
| | | | | | | |
| | | | | | | |

**Still missing:** how often it asks to reconnect. That needs several days of use.

Things worth trying: a new chat and an old one, the phone after a night idle, Wi-Fi and mobile data, and the first
proposal without having ticked "Propose new memories" (the app should ask for the extra permission).

## From the Cloudflare dashboard

| Date | Requests | CPU P50 | CPU P99 | "Exceeded CPU limit" errors | `authorize_completed` | `token_refreshed` | `oauth_error` |
|---|---|---|---|---|---|---|---|
| | | | | | | | |
| | | | | | | | |

CPU is in **Workers & Pages > second-brain > Metrics**. The events are in **Observability**:

| Event | Meaning |
|---|---|
| `authorize_completed` | A full sign-in. Every one after the first, per app, is a reconnection. |
| `token_refreshed` | A silent renewal. Expected about once an hour while in use. |
| `unauthorized` | A call without a valid token. `no_token` is normal when connecting; `token_rejected` followed by `token_refreshed` is a normal renewal. |
| `storage_error` | KV failed, most likely because the daily quota is gone. `path` tells whether it hit a sign-in, a renewal or a call. |
| `oauth_error` | Why a renewal or sign-in failed. If one comes right before a reconnection, the problem is probably here and not in the app. |
| `mcp_request` | One call: method, tool, client, status, result. `duration_ms` is time waiting on KV, not CPU. |

## CPU of the first cold call

The average hides this one, so measure it on its own, at least three times:

1. Leave the connector unused for an hour or more.
2. Ask Claude for one search and note the time.
3. Wait a few minutes. In **Metrics**, choose a time range that contains only that moment and read the highest value
   in **CPU time**. Check **Errors by outcome** for `Exceeded CPU limit`.

| Date | Idle for | CPU P99 | Did the call work? |
|---|---|---|---|
| | | | |
| | | | |
| | | | |

If it is over 10 ms:

- **The call still works:** write it down and go on. Cloudflare tolerates occasional calls over the limit, but does
  not say how many.
- **It fails (error 1102 or `Exceeded CPU limit`):** see the plan decision below.

## Free or paid plan (decided 2026-12-22)

Development stays on the free plan, and going over 10 ms is accepted while calls keep working. The trigger for the
paid Workers plan is calls failing with `Exceeded CPU limit` after the simple optimizations are in.

## Decision

| Result after a week | Decision |
|---|---|
| The tools never appear on the phone, although they work on the web, even after removing and adding the connector | **Stop.** The project depends on the phone. |
| It asks to reconnect every day or more, and the logs show no error on this side | **Stop**, or wait for a fix in the app. |
| It asks to reconnect, and `oauth_error` explains it | Fix it here and measure again. |
| Calls failing with "Exceeded CPU limit" | Not a stop. Move to the paid Workers plan, or make the server lighter. |
| Works on the phone with at most one reconnection a week | Go to phase 1. |

**Outcome:** _to be filled in_
