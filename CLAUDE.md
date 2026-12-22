# Conventions

- **Public repository.** Never commit personal data, real memories, account IDs, KV IDs, tokens or local paths.
  Sample data is about an invented person.
- **Phase 0 stays small.** No Postgres, vectors, approval page or paid Cloudflare features.
- Code, comments and README in English; `docs/*.pt-BR.md` and the sample notes in Brazilian Portuguese.
- Comments explain why, not what.

## Rules that protect the user

- Fail closed: use `loadConfig()` and refuse access when it returns null.
- Log through `src/log.ts`, metadata only. Never log arguments, results, tokens or e-mail.
- Never add a tool that approves proposals, and never let `search_memory` read them.
- Escape every value that comes from an OAuth client before it reaches HTML.

## Before committing

`npm run check && npm run typecheck && npm test && npm run test:e2e && npm run build`

Every security rule has a negative test. Keep it that way.
Publishing (`npm run deploy`) is done by the owner, not by an agent.
