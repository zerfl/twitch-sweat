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
- `src/core/`: the application. `core.ts` exposes `Core` (`start`, `stop`, `health`, `handleChatMessage`, `handleChatNotice`, `twitchTokens`); driving adapters call its methods. `ports.ts` holds the port interfaces and the `Ports` bundle. `twitch.ts` holds what Twitch tells the core as plain data (`ChatMessage`, `TwitchNotice`, `TwitchUser`). `commands/` holds the chat commands, `permissions.ts` who may run them, `bot-admins.ts` the Bot Admin list and its rules, `chat-outbox.ts` the rate-limited queue everything said in Twitch chat goes through, `people.ts` the `users` table.
- `src/core/generation/`: the Generation service (`service.ts`), reachable as `core.generations`: `submit(trigger)` records a pending Generation and queues it, `subscribe(listener)` is told every Generation that ends (succeeded or failed), `idle()` resolves when none is running. Also `prompt.ts` (pure: what the text model is asked), `styles.ts` (the Style catalogue as data) and `rate-limiter.ts` (the one queue all Attempts start through). `src/core/announcer.ts` subscribes and tells Twitch chat.
- `src/adapters/`: one file or folder per adapter. `http/server.ts` serves `Core` over HTTP; `system-clock.ts` is the real `Clock`; `twitch/twitch.ts` is the whole Twitch connection (EventSub in, chat API out, token refresh) and the only file that imports Twurple. `openai.ts` is the text and image models (the only file that imports the OpenAI SDK; SDK retries are off so the core counts Attempts); `cloudflare-images.ts` is the image host.
- Discord: `src/core/discord.ts` is everything the bot does there (Announcements in the `DISCORD_CHANNELS`, the Operator's private commands, replies to them), reached through `core.handleDiscordDm` and the `ports.discord` sender (`post(channelId, text)`, `dm(userId, text)`). `src/adapters/discord.ts` is the connection and the only file that imports discord.js; it connects in the background and retries, so Discord being down never stops startup. `DISCORD_ENABLED=false` skips it.
- `src/scripts/`: separate entry points. `twitch-authorize.ts` authorizes the bot account.
- `src/db/`: `database.ts` (Kysely on `pg`; bigint columns are read as `number`), `schema.ts` (table types), `migrations/` plus the list in `migrate.ts`. `core.start()` applies migrations.
- `test/harness/`: `bootApp()` in `boot.ts` starts the core with every port faked (`fakes.ts`), a fresh database in the run's shared Testcontainers Postgres, and the real HTTP adapter on an ephemeral port. `runMain()` in `process.ts` runs `src/main.ts` as a child process, with `TWITCH_ENABLED=false` and `DISCORD_ENABLED=false` so dummy credentials never reach Twitch or Discord.

### Tests

`pnpm test` (needs Docker) and `pnpm typecheck`. Tests go through `bootApp()`: act as the outside world would, assert on `app.get(path)`, messages recorded by fakes, and rows via `app.db`. Twitch input is `app.twitch.say(user, text)` and `app.twitch.notice({...})` (`test/harness/twitch.ts`, which also exports `BROADCASTER`); what the bot said in chat is `app.fakes.twitchChat.sent`, and `app.fakes.twitchChat.failNext()` makes a send fail. Discord input is `app.discord.dm(authorId, text)` (`test/harness/discord.ts`, which also exports `OPERATOR_DISCORD_ID` and `DISCORD_CHANNELS`); what the bot sent is `app.fakes.discord.posts` (channel messages) and `app.fakes.discord.dms`, and `app.fakes.discord.failNext()` makes a send fail. `app.restart()` reboots on the same database. Time only moves through `app.fakes.clock.advance(ms)`, which runs due timers and awaits them. Core code takes time from `ports.clock` (`now`, `every`, `after`), never `Date.now()` or real timers.

### Adding things

- Port: add the interface and a field on `Ports` in `src/core/ports.ts`, a scriptable fake in `test/harness/fakes.ts` (`createFakes()`), and the real adapter in `src/adapters/`, wired in `src/main.ts`.
- Driving adapter (Twitch, Discord): add a method to `Core` taking plain data; the adapter translates SDK events into calls to it and is started in `src/main.ts` after `core.start()`. Tests call the `Core` method directly.
- Table: new file in `src/db/migrations/`, registered in `src/db/migrate.ts`, with its type in `src/db/schema.ts`. Never edit a shipped migration. Timestamps are `timestamptz` written from `ports.clock.now()`.
- HTTP route: add to `routes` in `src/adapters/http/server.ts`.
- Command: export a `Command` (`src/core/commands/command.ts`: name, permission, `run` returning the reply or nothing) from a file in `src/core/commands/` and add it to the list in `createChatCommands` in `commands/index.ts`. A command that needs the database or a port is built by a factory taking those (see `commands/admins.ts`), called where the list is built, with the dependency added to `CommandDeps`. A caller without the permission is ignored silently.
- Permission level: add it to `Permission` and to `allows` in `src/core/permissions.ts` (`anyone`, `bot_admin`, `broadcaster`). Every check reads the database.
- Bot Admins: `src/core/bot-admins.ts` owns the `bot_admins` table and every rule about changing it. `add(actor, name)` and `remove(actor, name)` take an `Actor` (a Twitch user or the Operator) and return an outcome; callers (chat commands, later the Operator's Discord DMs) only word the reply and must not re-implement the rules. The Broadcaster is a Bot Admin without a row.
- Resolving a typed name to a Twitch account: `ports.twitchUsers.lookupByLogin(login)`; null for malformed or unknown names. In tests, accounts exist once added with `app.fakes.twitchUsers.add(user)`; rename by editing `app.fakes.twitchUsers.known`.
- Chat output: `chat.send(text)` on the outbox in `core.ts`, never `ports.twitchChat` directly.
- Twitch notice handling: `handleChatNotice` in `core.ts` receives every subscription notice as a `TwitchNotice`; shared-chat events from other channels are already dropped there. A new notice field is added to the type in `src/core/twitch.ts` and mapped in `toNotice` in the adapter.
- Trigger kind: add a member to the `Trigger` union in `src/core/generation/service.ts` and handle it in `submit`, which decides Subject Name, Recipient and Style and writes the `generations` row. Everything after that (queue, Attempt, records, telling subscribers) is shared.
- Reacting to finished Generations (Announcements, WebSocket push, Discord replies): `core.generations.subscribe(listener)`. The listener gets a `FinishedGeneration` with the original `trigger`, and is awaited before `idle()` resolves; a listener that throws is logged and does not affect the others.
- Generation tests: script `app.fakes.textModel` (`replyWith`, `requests`, `beforeReply`), `app.fakes.imageModel` (`prompts`, `image`, `holdNext()`), `app.fakes.imageHost` (`uploads`; links are `https://images.test/<imageId>.png`); each has `failNext(error?)` and `takes(ms)`, which moves the fake clock during the call. After triggering, `await app.idle()` before asserting. `bootApp({ imagesPerMinute })` sets the queue limit (default 100).
- Operator command (Discord DM): add an entry to `commands` in `src/core/discord.ts`, keyed by the word including `!`; it gets the rest of the line and answers with `tellOperator`. Rules live in the core modules it calls (`botAdmins`, `generations`), not here.
- Discord wording for a new Trigger kind: `announcement` in `src/core/discord.ts`. Subscription Triggers are thanked for `thankedFor(trigger)`; an Operator-issued Manual Generation reads like a sub.
- Subscription Triggers: `decideTrigger(notice)` in `src/core/generation/subscription.ts` is the Trigger rules table as one pure function, returning a `SubscriptionTrigger` to submit or a skip with its reason; `handleChatNotice` only calls it and submits. A rule that needs stored facts (Opt-out, Banned Gifter) is added there with the facts passed in, and the skip is recorded where `handleChatNotice` logs it. The Trigger's `kind` is the notice type; for gifts `gifter` is who paid, which is the Recipient themselves for `community_sub_gift` and `pay_it_forward`. `submit` answers `duplicate` for a notice whose `messageId` already has a Generation.
- Twitch Announcement of a subscription-triggered Generation: the text is `subscriptionText` and the single exit is `announceSubscription`, both in `src/core/announcer.ts`. Mute and the record of each Announcement go in `announceSubscription`; replies to commands never pass through it.
