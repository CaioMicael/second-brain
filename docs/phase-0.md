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

These are estimates. **The real CPU number only exists after publishing.** The first call after a quiet period is
the risk: a personal server is idle most of the time, so many calls may land on a fresh Worker.

## Daily log

| Date | App (iOS, Android, web) | Tools listed? | Search worked? | Proposal worked? | Times asked to reconnect | Notes |
|---|---|---|---|---|---|---|
| | | | | | | |
| | | | | | | |
| | | | | | | |
| | | | | | | |
| | | | | | | |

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

## Decision

| Result after a week | Decision |
|---|---|
| The tools never appear on the phone, although they work on the web, even after removing and adding the connector | **Stop.** The project depends on the phone. |
| It asks to reconnect every day or more, and the logs show no error on this side | **Stop**, or wait for a fix in the app. |
| It asks to reconnect, and `oauth_error` explains it | Fix it here and measure again. |
| "Exceeded CPU limit" on more than 1 in 100 calls | Not a stop. Choose between a lighter server and the paid Workers plan. |
| Works on the phone with at most one reconnection a week | Go to phase 1. |

**Outcome:** _to be filled in_
