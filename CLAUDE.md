## Agent skills

### Issue tracker

Issues live in GitHub Issues for `zerfl/twitch-sweat`, via the `gh` CLI. See `docs/agents/issue-tracker.md`.

### Triage labels

Default vocabulary: `needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`. See `docs/agents/triage-labels.md`.

### Domain docs

Single-context: one `GLOSSARY.md` and `docs/adr/` at the repo root, created lazily. See `docs/agents/domain.md`.

## ARCHITECTURE

A core that never imports an SDK, ports it depends on, adapters around it. Node 24 runs the TypeScript directly: erasable syntax only, relative imports end in `.ts`, `import type` for types.

- `src/main.ts`: composition root. The only place that reads the environment and wires real adapters.
- `src/config.ts`: zod schema for every environment key. A new key goes here, in `.env.template`, and in `validEnv()` in `test/harness/process.ts`.
- `src/core/`: the application. `core.ts` exposes `Core` (`start`, `stop`, `health`); driving adapters call its methods. `ports.ts` holds the port interfaces and the `Ports` bundle.
- `src/adapters/`: one file or folder per adapter. `http/server.ts` serves `Core` over HTTP; `system-clock.ts` is the real `Clock`.
- `src/db/`: `database.ts` (Kysely on `pg`; bigint columns are read as `number`), `schema.ts` (table types), `migrations/` plus the list in `migrate.ts`. `core.start()` applies migrations.
- `test/harness/`: `bootApp()` in `boot.ts` starts the core with every port faked (`fakes.ts`), a fresh database in the run's shared Testcontainers Postgres, and the real HTTP adapter on an ephemeral port. `runMain()` in `process.ts` runs `src/main.ts` as a child process.

### Tests

`pnpm test` (needs Docker) and `pnpm typecheck`. Tests go through `bootApp()`: act as the outside world would, assert on `app.get(path)`, messages recorded by fakes, and rows via `app.db`. `app.restart()` reboots on the same database. Time only moves through `app.fakes.clock.advance(ms)`, which runs due timers and awaits them. Core code takes time from `ports.clock`, never `Date.now()` or `setInterval`.

### Adding things

- Port: add the interface and a field on `Ports` in `src/core/ports.ts`, a scriptable fake in `test/harness/fakes.ts` (`createFakes()`), and the real adapter in `src/adapters/`, wired in `src/main.ts`.
- Driving adapter (Twitch, Discord): add a method to `Core` taking plain data; the adapter translates SDK events into calls to it and is started in `src/main.ts` after `core.start()`. Tests call the `Core` method directly.
- Table: new file in `src/db/migrations/`, registered in `src/db/migrate.ts`, with its type in `src/db/schema.ts`. Never edit a shipped migration. Timestamps are `timestamptz` written from `ports.clock.now()`.
- HTTP route: add to `routes` in `src/adapters/http/server.ts`.
- Command: none exist yet; the ticket that adds the first one decides where handlers live and records it here.
