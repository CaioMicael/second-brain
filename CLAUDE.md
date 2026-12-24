# Conventions

- **Public repository.** Never commit personal data, real memories, account IDs, KV or Neon IDs, connection strings,
  tokens or local paths.
  Sample data is about an invented person.
- **Phase 1 is the core:** database, hybrid search, then a review page and a daily backup. The last two do not exist
  yet. No paid Cloudflare or Neon features.
- **Fictional data only**, until the review page exists and a backup has been restored once.
- Work on a Neon development branch (`neon checkout <name> --create`), never on `production`. The scripts in `db/` act
  on the branch that `.env.local` points to.
- A migration that was applied is never edited: add a new file.
- Code, comments and README in English; `docs/*.pt-BR.md` and the sample notes in Brazilian Portuguese.
- Comments explain why, not what.

## Rules that protect the user

- Fail closed: use `loadConfig()` and refuse access when it returns null.
- Log through `src/log.ts`, metadata only. Never log arguments, results, tokens or e-mail, nor the message of a database
  error, which can quote stored text.
- Never add a tool that approves proposals, and never let a tool read them.
- The database enforces that, not the code. The Worker connects only as `brain_mcp`, which cannot approve, change or
  delete facts. Never give it the owner's connection string, and never give the MCP tools the `brain_review` one.
- A new table needs row level security, a view needs `security_invoker`, and nothing is `SECURITY DEFINER`.
  `test/db/access.test.ts` lists every privilege of `brain_mcp`: when it fails, question the migration, not the test.
- Escape every value that comes from an OAuth client before it reaches HTML.

## Before committing

`npm run check && npm run typecheck && npm test && npm run test:e2e && npm run build`

After changing `db/` or `src/search.ts`, also run `npm run test:neon` and `npm run test:e2e -- --neon` on a development
branch, and `npm run eval` if the ranking changed.

Every security rule has a negative test. Keep it that way.
Publishing (`npm run deploy`, and anything on the `production` branch) is done by the owner, not by an agent.
