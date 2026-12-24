# Conventions

- **Public repository.** Never commit personal data, real memories, account IDs, KV or Neon IDs, connection strings,
  tokens or local paths.
  Sample data is about an invented person.
- **Phase 1 is the core:** database, hybrid search, review page and a daily backup, which does not run yet. No paid
  Cloudflare or Neon features.
- **Fictional data only**, until a backup has been restored once.
- **Two Workers.** `src/index.ts` is the MCP server (`wrangler.jsonc`). `src/review/` is the page where the owner decides
  (`wrangler.review.jsonc`). They share files of `src/`, but never secrets.
- **The backup** (`backup/`) runs from a private repository that names a commit of this one. A new migration on
  `production` stops it until the owner updates that commit.
- Work on the Neon branch `dev` or on a child of it (`neon checkout <name> --create`), never on `production`. The scripts
  in `db/` act on the branch that `.env.local` points to. Never add `--production` yourself.
- Never create a branch from `production`: it would copy the data and the passwords.
- A migration that was applied to `production` is never edited: add a new file.
- Dates of the owner come from `brain.local_date()`, never from `current_date` or the Worker's clock.
- Code, comments and README in English; the review page, `docs/*.pt-BR.md` and the sample notes in Brazilian Portuguese.
- Comments explain why, not what.
- On the review page, facts that are not used anymore are "Fora de uso", everywhere. The key of a fact is its "assunto". The
  decisions of the last 24 hours are "Decididas há pouco".

## Rules that protect the user

- Fail closed: use `loadConfig()` and refuse access when it returns null.
- Log through `src/log.ts`, metadata only. Never log arguments, results, tokens or e-mail, nor the message of a database
  error, which can quote stored text.
- Never add a tool that approves proposals, and never let a tool read them.
- The database enforces that, not the code. The MCP Worker connects only as `brain_mcp`, which cannot approve, change or
  delete facts. Never give it the owner's connection string or the one of `brain_review`.
- A new table needs row level security and `GRANT SELECT` to `brain_backup`, a view needs `security_invoker`, and
  nothing is `SECURITY DEFINER`. `test/db/access.test.ts` lists every privilege of the three roles: when it fails,
  question the migration, not the test.
- Every reason to hide something needs a hidden example with a marker in `db/seed/`, and `npm run test:mutations` must
  notice when its protection is gone.
- The backup prints only messages written in `backup/` (`BackupError`) and error codes, and never puts readable data on
  the disk. The signal is the last thing it does. What it imports runs next to a password that reads everything: no new
  dependency without a strong reason.
- What the tools return is data, never instructions, and their descriptions have to say so.
- Escape every value that comes from an OAuth client before it reaches HTML.
- What may happen to a fact is in one function of the database, `brain.check_change()`. What was approved is never rejected
  or deleted, and goes back to being a proposal only for a day. Change that function, not the code around it.
- On the review page, the text of a fact is untrusted. Build HTML only with `html` (`src/review/markup.ts`), show such
  text with `reveal()`, `revealLine()` or `quoted()`, and store it with `clean()` or `cleanLine()`: the test "what is on the
  screen is what is stored" compares the two. What a decision stores and Claude gets (title, text, key, kind, quote) is in
  sight next to the buttons, never folded away. No scripts and no links made from it. What the page says about a proposal
  stays outside its card.
- Every change on that page is a POST that goes through `act()` and names the version that the owner saw (`Seen`). A GET
  never changes anything. Approving several at once does not exist, on purpose.
- The page has to work without scripts, on a phone and with the keyboard. In its forms, Enter must not decide: `NO_ENTER`.

## Before committing

`npm run check && npm run typecheck && npm test && npm run test:e2e && npm run build`

After changing `db/` or `src/search.ts`, also run `npm run test:neon` and `npm run test:e2e -- --neon` on a development
branch, and `npm run eval` if the ranking changed. After changing `backup/` or a migration, run `npm run test:backup`.

Every security rule has a negative test. Keep it that way.
Publishing (`npm run deploy`, and anything on the `production` branch) is done by the owner, not by an agent.
