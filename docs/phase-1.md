# Phase 1: database and search

Measured on 2026-12-24 with fictional data, on a Neon development branch (Postgres 18, Ohio, free plan) and the real
Workers AI. This file is public: numbers and behavior only.

## The database

| Table | What it holds |
|---|---|
| `source` | Where something came from. No role can change it, except how sensitive it is. |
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
- "Today" is the day in São Paulo, defined once in `brain.local_date()`.
- Passages exist only after approval, so a proposal has nothing to be found by. When an approved text changes, its old
  embedding goes away with it.

| | Owner | `brain_mcp` (the tools) | `brain_review` (future page) |
|---|---|---|---|
| Used by | Migrations and scripts, from the owner's computer | The Worker | Nobody yet: it has no login |
| Reads | Everything | Approved, current and not restricted | Everything |
| Adds | Everything | Proposals (always `proposed` and `personal`) and usage records | Facts, sources, evidence, documents, projects |
| Changes | Everything | Nothing | Facts, documents, projects, and how sensitive a source is |
| Deletes | Everything | Nothing | Only passages, which the trigger rebuilds |

[test/db/access.test.ts](../test/db/access.test.ts) tries to break this with real logins: approving, editing, deleting,
reading proposals, inserting one that is already approved, switching roles, turning row level security off and more. It
also grants too much on purpose and checks that row level security still holds.

[test/db/mutations.ts](../test/db/mutations.ts) checks those tests. It removes one protection at a time (a policy, one
condition of a policy, a privilege, a trigger, a constraint) and expects some test to fail. On 2026-12-24 all 204 were noticed, 94 of
them by the exact list of privileges alone.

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

So the first call is likely to sit around the 10 ms of the free plan, and sometimes above it. Startup takes about
330 ms with the profiler on, against a limit of 1 s. The bundle has 267 KiB compressed, against a limit of 3 MB.

**Still to do:** measure CPU in production, and what region the Worker runs in when the Claude app calls it.
