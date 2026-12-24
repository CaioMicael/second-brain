# Phase 1: database, search and review page

Measured on 2026-12-24 with fictional data, on a Neon development branch (Postgres 18, Ohio, free plan) and the real
Workers AI. This file is public: numbers and behavior only.

## The database

| Table | What it holds |
|---|---|
| `source` | Where something came from. No role can change it. |
| `fact` | One piece of information, with its key, status, validity and sensitivity. Every fact has a source. |
| `evidence` | Other sources that support or contradict a fact. |
| `document` | Whole texts, such as a style guide. |
| `project` | Goal, next step and last progress. |
| `usage` | What was searched and which memories came back. |
| `passage` | What the search reads: a fact, a project or a section of a document, with its embedding. Made by a trigger. |

Rules kept by the database itself:

- At most one approved fact per key on any given day (an exclusion constraint over the validity period).
- An approved fact has a key, a kind, an approval date and a source.
- A source that backs a restricted fact, as its origin or as evidence, becomes restricted too. Without that, its text
  would come out through any other fact with the same source. It can only be opened up again after the fact is.
- A fact that is out of use has the date when that happened, whether or not another one replaced it.
- "Today" is the day in São Paulo, defined once in `brain.local_date()`.
- Passages exist only after approval, so a proposal has nothing to be found by. When an approved text changes, its old
  embedding goes away with it.

| | Owner | `brain_mcp` (the tools) | `brain_review` (the review page) | `brain_backup` |
|---|---|---|---|---|
| Used by | Migrations and scripts, from the owner's computer | The MCP Worker | The review Worker | The daily backup |
| Reads | Everything | Approved, current and not restricted | Facts in any status with their sources, but nothing restricted. No documents, projects or searches | Everything but the passages, which are rebuilt |
| Adds | Everything | Proposals (always `proposed` and `personal`) and usage records | Nothing but passages, through the trigger | Nothing |
| Changes | Everything | Nothing | Of a fact: key, kind, title, text, status and the two dates of a decision. Of a passage: its embedding | Nothing |
| Deletes | Everything | Nothing | Proposals after they expire, conversations that no fact uses, and passages, which the trigger rebuilds | Nothing |

For `brain_review`, the database also refuses to:

- approve or reject a proposal that expired, or give it more time;
- approve something that was rejected, or change a proposal without deciding;
- change where a fact came from, what it rests on, how sensitive it is or when it holds.

[test/db/access.test.ts](../test/db/access.test.ts) tries to break this with real logins: approving, editing, deleting,
reading proposals, inserting one that is already approved, switching roles, turning row level security off and more. It
also grants too much on purpose and checks that row level security still holds.
[test/db/review.test.ts](../test/db/review.test.ts) does the same with the decisions of the review page.

[test/db/mutations.ts](../test/db/mutations.ts) checks those tests. It removes one protection at a time (a policy, one
condition of a policy, a privilege, a trigger, a constraint) and expects some test to fail. On 2026-12-24 all 297 were noticed,
147 of them by the exact list of privileges alone.

## The review page

A Worker of its own, so the MCP server never holds the password of `brain_review`, not even in memory. The two bundles
have none of each other's secrets.

**Sign-in.** GitHub, with the same numeric ID as the MCP server, and an OAuth App of its own. Since August 2026 one App
accepts up to ten callback addresses, so a second one is no longer required. It is still better: the App's secret also
signs the session cookie, and the MCP server should not know it.
[Cloudflare Access](https://developers.cloudflare.com/cloudflare-one/setup/) could stand in front without any code, but
it asks for payment details even on its free plan (checked on 2026-12-24).

**What it does against each attack.** Every defense in the table has a test that fails without it:

| Attack | Defense |
|---|---|
| Markup, scripts or links in a proposal | Every value is escaped by the template itself, nothing becomes a link, and the content security policy allows no scripts |
| Characters that hide or reorder text | Shown with a mark, and removed from the title and the text that are stored. If they are in the quote, which nobody can edit, the proposal can only be rejected |
| Text pushed out of sight | Blank lines and spaces are evened out, the whole text comes before the buttons, and it stays inside its box |
| A quote that the owner never said | Cannot be detected. The page says who wrote it |
| A form on another site | Exact `Origin`, a token in the form and a `SameSite=Strict` cookie. The MCP server counts as another site here, although for cookies it is the same one |
| A link that decides | A GET never changes anything |
| The page inside a frame | `frame-ancestors 'none'` and `X-Frame-Options` |
| Someone else's sign-in, or an old one | The state and the PKCE secret are in a signed cookie of the browser that started, for ten minutes |
| A cookie made up, or a login cookie used as a session | Signed, with the time when it ends. A session names the account, which a login cookie does not have |
| A redirect to another site | No address is ever taken from the request |
| A copy of the page left behind | `no-store` |
| A proposal that changed, was decided or expired after the page was opened | The decision names the version of the row that was on the screen, and does nothing with another one |
| A fact approved or corrected in the meantime with the same key | The replacement names its version too. Approving one and retiring the other are one statement: both or neither |

**When Workers AI fails**, the approval counts. The fact is found by its words, and the page offers to try the embedding
again.

**Clearing.** Once a day the Worker deletes the proposals that expired, rejected ones included, with their conversations.
It wakes the database for about five minutes, which is less than 1 of the 100 free compute hours a month.

## The backup

[docs/backup.pt-BR.md](backup.pt-BR.md) says how to set it up and what to do when it fails. These are the reasons.

**`pg_dump`, and only the data.** It takes care of the order of the tables, the generated columns and the counter. The
schema comes from the migrations, which go inside the encrypted file, because a full copy of a Neon database does not
bring back every limit: `brain_mcp` could create temporary tables again. The passages stay out. Triggers rebuild them, and
`npm run db:embed` makes the vectors again.

**`BYPASSRLS` instead of policies.** With a policy for each table, a forgotten one gives an empty table and no error. This
way, a table that was not granted stops the backup.

**What makes it refuse, or what notices.** Every case but the last has a test:

| Problem | What notices |
|---|---|
| A row or a table is missing from the copy | The restored copy is compared with the original: rows and SHA-256 of each table, in the same snapshot that `pg_dump` read |
| A new table was not granted, or is outside the schema | A permission error, or the list of tables in the catalog |
| The database is empty | A copy without facts is refused |
| The migrations are not the ones of this commit | Their names and checksums |
| The B2 key can read or delete | The list of capabilities that B2 returns at sign-in |
| The upload is refused or arrives changed | Status, name and SHA-1. Three attempts when it may be temporary |
| Healthchecks.io does not know the address | It answers 200 anyway, so the text has to be exactly `OK` |
| The robot does not run at all | Healthchecks.io, which expects a signal every day |

**Post-quantum keys** (`age1pq1...`), because the files are meant to stay secret for long. There are two, and either one
opens the copies.

**What a stolen password or key gives.** The one of `brain_backup`: the whole memory, to read. The one of B2: uploading and
hiding files, with 30 days to notice before a hidden one is deleted. The public keys: making a file that opens, which is
why the log has the SHA-256 of the real ones.

Measured with 67 facts: a file of about 23 KB, and 3 seconds to restore and compare. Tested on Neon with the real
`pg_dump` 18.7, and against a local imitation of B2 and Healthchecks.io made from their documentation. The real services
and GitHub Actions had not run it yet on 2026-12-24.

## Development branches

A Neon branch is born with the data **and the passwords** of its parent. A child of `production` would take the real
memories to a place where tests run, and a leak there would open production.

So `dev` is a separate root, created with `--schema-only`, and holds only fictional data. New branches come from it,
because `neon.ts` says so, and creating one fails if `dev` does not exist. Even a schema-only branch keeps the owner's
password (checked on 2026-12-24), so `dev` got its own. The free plan allows three root branches.

The scripts protect the same border: they read the branch and its address from the same file, ask the server whether it
is that branch, and touch `production` only with `-- --production`. The fictional data does not load into a database
that has anything else.

## Search quality

70 fictional questions about 70 memories. The right memory counts as found when it is among the first five.
"4 queries" is the question plus three rewrites, which another model (gpt-oss-120b) wrote after seeing only the
questions.

**38 questions used to choose how the search works**, plus 6 without an answer:

| | Top 5 | Same words | Paraphrase | Broad | Recall@5 | First place | MRR |
|---|---|---|---|---|---|---|---|
| Words, 1 query | 16 | 12/12 | 0/18 | 4/8 | 0.40 | 13 | 0.38 |
| Meaning, 1 query | 32 | 12/12 | 15/18 | 5/8 | 0.81 | 23 | 0.70 |
| Hybrid, 1 query | 28 | 12/12 | 11/18 | 5/8 | 0.71 | 16 | 0.56 |
| Words, 4 queries | 25 | 12/12 | 7/18 | 6/8 | 0.62 | 18 | 0.54 |
| Meaning, 4 queries | 35 | 12/12 | 17/18 | 6/8 | 0.88 | 25 | 0.76 |
| **Hybrid, 4 queries** | **33** | 12/12 | 15/18 | 6/8 | 0.82 | 25 | 0.75 |

**26 questions kept apart** and used only after the search was final:

| | Top 5 | Same words | Paraphrase | Broad | Recall@5 | First place | MRR |
|---|---|---|---|---|---|---|---|
| Words, 1 query | 11 | 6/6 | 1/14 | 4/6 | 0.36 | 9 | 0.37 |
| Meaning, 1 query | 24 | 6/6 | 14/14 | 4/6 | 0.87 | 16 | 0.71 |
| Hybrid, 1 query | 22 | 6/6 | 11/14 | 5/6 | 0.78 | 13 | 0.63 |
| Words, 4 queries | 18 | 6/6 | 7/14 | 5/6 | 0.60 | 10 | 0.51 |
| Meaning, 4 queries | 24 | 6/6 | 13/14 | 5/6 | 0.85 | 18 | 0.80 |
| **Hybrid, 4 queries** | **24** | 6/6 | 13/14 | 5/6 | 0.85 | 19 | 0.80 |

What changed because of the first set: a match by words now weighs as much as the share of the query's words it has.
Before that, the hybrid search found 28 of 38, because words that are everywhere, like the person's name, gave full
votes to unrelated notes.

**What this shows:** words alone are not enough, and meaning makes the biggest difference. **The hybrid did not beat
meaning alone:** with four queries it lost by two in the first set and tied in the second, and with a single one it was
worse in both. That is why the tool asks for 3 or 4 versions of the question.

**Why keep the hybrid:** it goes on working, by words, when Workers AI is down or its daily quota is gone. It may also
help with names and codes, but nothing here proves that.

**What it does not show:**

- **How it does with real data.** The same author wrote the memories, the questions and the answers, the texts are short
  and clean, and there are few of them. Expect worse.
- **Small differences.** One or two questions more or less mean nothing with sets of this size.
- **That Claude answers well.** It only measures whether the right memory comes back.
- **That it knows when there is no answer.** It always returns the closest memories, also for the 6 questions that have
  none. Claude has to notice.

Repeat with `npm run eval` and `npm run eval -- --holdout`. The second set stops being a fair test once someone changes
the search because of it. The weight of the words was chosen with the first set, so do not tune it further there:
that needs new questions, about real data.

## Speed

| What | Result |
|---|---|
| Search inside Postgres, 86 passages | about 5 ms |
| Search inside Postgres, 5,000 more passages with random embeddings | about 215 ms |
| Search from a laptop in Brazil, database awake | about 170 ms, almost all of it distance |
| The same, database asleep | about 950 ms, 4 of 4 without an error |

If the first request fails because the database is still waking up, the Worker tries once more.

## CPU on the Worker

Estimate on a laptop, in the local Workers runtime, without the OAuth part (about 2 ms more in a fresh Worker, see
[phase-0.md](phase-0.md)). Medians of 9 fresh Workers per run:

| Call | First in a fresh Worker | Warm |
|---|---|---|
| `search_memory`, 4 queries | 8 to 9 ms (11 to 12 before warming up the database driver at startup) | 3.5 ms |
| `propose_memory` | 8 ms, before that change | 2.5 ms |
| Review page: list with 6 proposals | 12 ms | 2 ms |
| Review page: approve one, with its embedding | 18 ms | 5 ms |

So the first call is likely to sit around the 10 ms of the free plan, and sometimes above it. An approval costs the
most. If the Worker were stopped halfway through one, the decision would already be stored, and the page would offer to
finish the embedding.

| | MCP server | Review page | Limit |
|---|---|---|---|
| Bundle, compressed | 268 KiB | 69 KiB | 3 MB |
| Startup, with the profiler on | 330 to 410 ms | about 410 ms | 1 s |

**Still to do:** measure CPU of both in production, and what region the Worker runs in when the Claude app calls it.
