# Implementer conventions (read first)

Spec: `gh issue view 1 -R zerfl/twitch-sweat`. Your ticket: `gh issue view <n>`. Vocabulary: `GLOSSARY.md`. Decisions: `docs/adr/`.
Integration branch: `rewrite`. The old bot (prompts, styles, command texts, Cloudflare/OpenAI usage) is readable at commit `964580a`, e.g. `git show 964580a:src/index.ts`.
Library research is in `docs/research/`; notes from earlier tickets are in `docs/implementation-notes.md`.

## Rules

- pnpm only. Node 24 runs TypeScript directly (type stripping): erasable syntax only (no enums, no parameter properties, no namespaces), relative imports end in `.ts`, `import type` for types. tsconfig strict, used for typecheck only.
- Architecture: a core that never imports an SDK, depending on ports (interfaces); adapters implement ports. Existing layout on `rewrite` wins; follow it.
- Tests: Vitest, one seam. Boot the app core with fake adapters and a real Postgres, drive it like the outside world (Twitch notices, chat commands, Discord DMs), assert only on outside-visible results (messages sent, HTTP/WS output, DB rows). No tests of internals, no tautological tests. Pure functions (prompt builder, import filter) may get small direct tests.
- Docker is available. Tests get Postgres from Testcontainers (`@testcontainers/postgresql`, image `postgres:17-alpine`) via the shared harness: one container per test run, isolated per test file (fresh database or schema). Other agents run tests concurrently in other worktrees, so never use fixed host ports or fixed container names. Verify the compose stack builds and comes up when your ticket touches it, using a unique project name (`docker compose -p <something-unique>`), and tear it down afterwards. Never call real Twitch, Discord, OpenAI or Cloudflare. Never read or print `.env`.
- Kysely for queries, migrations run at startup. zod for config. pino for logs.
- Comments short; none that restate the code.
- Commits: scoped Conventional Commits `type(scope): subject`, one logical change each. Never mention Claude/Anthropic/AI, no co-author or generated-by trailers.
- Do not push. Do not close or edit GitHub issues (you may add a comment only if the ticket asks for a finding to be noted).
- Before reporting done: `pnpm test` and typecheck pass, your branch has `rewrite` merged in, working tree clean.
- Report back in under 150 words: branch name, what was built, anything deviating from the ticket or left undone, and anything later tickets must know. If a later ticket must know it, also append it to `docs/implementation-notes.md`.
