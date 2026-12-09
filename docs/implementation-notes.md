# Implementation notes for the rewrite (issue #1)

Working record of the rewrite on branch `rewrite`. Everything an agent needs to resume lives in the repo and on the issues; nothing depends on files outside them.

## How the work is run

- Tickets are the sub-issues of #1; their blocking edges are GitHub issue dependencies. One branch per ticket (`ticket-<n>`), merged into `rewrite`.
- Library research is in `docs/research/`.
- Rules for implementers are in `docs/agents/implementing.md`.
- The section "Notes from tickets" below is appended to by each ticket for the ones after it.

## Progress

Merged into `rewrite`: #2, #3, #4, #6, #9, #12.
In flight when this was last updated: #5, #7, #8, #10, #11, #13, #14.
Not started: #15 (needs #7, #8, #9).
After all tickets: code review of `rewrite`, fixes, then close the tickets.

## Notes from tickets

### From ticket 2 (walking skeleton, branch `ticket-2`)

- Layout and how-to-add recipes are in the repo `CLAUDE.md` under ARCHITECTURE. Read it first.
- Tests: `const app = await bootApp()` from `test/harness/boot.ts`. It gives `app.core`, `app.db` (Kysely), `app.fakes`, `app.get(path)` (real HTTP adapter, ephemeral port), `app.stop()`, `app.restart()` (same database and fakes). Teardown is automatic. Each `bootApp()` gets its own database.
- New port: interface + field on `Ports` (`src/core/ports.ts`), fake in `createFakes()` (`test/harness/fakes.ts`), real adapter wired in `src/main.ts`.
- Twitch/Discord input: add a plain-data method on `Core`; tests call it directly, the SDK adapter calls it in production.
- Time: core uses `ports.clock.now()` and `ports.clock.every(ms, task)` only. Tests move time with `await app.fakes.clock.advance(ms)`. If you need one-shot delays (rate-limited queue), extend `Clock` and `FakeClock` rather than using real timers.
- `src/config.ts` already validates every key in the spec (plus `HTTP_PORT`, `LOG_LEVEL`); `DISCORD_CHANNELS` is parsed to `string[]`, numbers are numbers. `main.ts` holds `config`; pass values into adapters/core from there. A new key also goes in `.env.template` and `validEnv()` in `test/harness/process.ts`.
- Kysely 0.29: `Migrator` is imported from `kysely/migration`, not `kysely`. Migrations are registered by hand in `src/db/migrate.ts`.
- bigint columns are read as JS `number` (type them `number` in `src/db/schema.ts`).
- `process_runs` exists (start, last heartbeat every 30 s, clean stop). `connection_events` does not yet.
- Compose must stay valid for `docker stack deploy`: no `depends_on` conditions, no `container_name`; check with `docker stack config -c compose.yaml` (needs a `.env` file present).
- ESLint was removed (its config was already incompatible with ESLint 9); Prettier remains (`pnpm format`).

### Delivery sequence (orchestrator decision, also on issues #1, #4, #13)

Decision (found during research): the WebSocket cursor must not be the Generation ID. IDs are assigned when a Generation is created, and Generations finish out of order, so replaying "everything with a higher ID than the last one seen" can skip a Generation that was created earlier but finished later. Instead, a succeeded Generation is given a separate delivery sequence number at the moment it succeeds, taken from its own database sequence. That number is what WebSocket messages carry, what clients send back on reconnect, and what HTTP "recent" paging orders by. Assignments are serialized (single writer or advisory lock) so a lower number never becomes visible after a higher one. The Generation ID stays the identity used in URLs and Cloudflare metadata.

### From ticket 3 (Twitch connection and first commands, branch `ticket-3`)

- Recipes are in the repo `CLAUDE.md` ARCHITECTURE ("Adding things"): command, permission level, chat output, notice handling.
- Tests: `await app.twitch.say(user, '!cmd args')`, `await app.twitch.notice({ type: 'sub_gift', chatter, tier: '1000', recipient, communityGiftId: null })` (`messageId` and `sourceBroadcasterId` optional; `chatter: null` = anonymous). `BROADCASTER` is exported from `test/harness/twitch.ts`. Sent chat: `app.fakes.twitchChat.sent` (string[]); `app.fakes.twitchChat.failNext()` fails one send.
- Plain-data Twitch types: `src/core/twitch.ts` (`TwitchUser {id, login, displayName}`, `ChatMessage`, `TwitchNotice` union on `type`). `core.handleChatNotice` currently only stores the people named; the Generation ticket adds the Trigger logic there. Foreign shared-chat events are already dropped in the core (`isForeign`); `shared_chat_*` notice types never leave the adapter.
- `TwitchNotice.months`: `durationMonths` for `sub`, `cumulativeMonths` for `resub`. Gifter fields of `resub`/`gift_paid_upgrade`/`pay_it_forward` are not mapped yet; add to the type and to `toNotice` in `src/adapters/twitch/twitch.ts` if needed.
- Commands: `src/core/commands/` (`Command` = name, permission, `run({caller, args}) -> reply | undefined`), listed in `commands/index.ts`. The list is a module constant with no dependencies; the first command needing the database or a port should turn it into a factory. `args` is the raw trimmed rest of the line.
- Permissions: `src/core/permissions.ts`, levels `'anyone' | 'bot_admin'`; `isBotAdmin` is async and Broadcaster-only. The Bot Admin ticket adds the table lookup there and a `'broadcaster'` level for `!deladmin`.
- All Twitch chat output must go through the outbox (`chat.send` in `core.ts`): 20 messages per 30 s, sliding window, ordered; waiting messages are dropped at stop. `send` resolves when the message is sent, failed (logged, not thrown) or parked for the limit.
- `Clock` now has `after(delayMs, task)` (one-shot), in `FakeClock` too.
- `users` table: `twitch_user_id` (text PK), `login` (indexed, not unique), `display_name`, `first_seen_at`, `last_seen_at`. `createPeople(db, clock).remember(...users)` upserts. No Helix user lookup port exists yet (needed by `!aisweatling`, `!addadmin`, import).
- `twitch_tokens` is a single row; `core.twitchTokens` (`load(seed)`, `save(token)`) or `createTwitchTokenStore(db, clock)` standalone.
- New config key `TWITCH_ENABLED` (default true). `validEnv()` sets it to `false` so `runMain()` tests never contact Twitch. The Discord ticket will need the same kind of switch for `main.test.ts`.
- Twitch adapter start failure (dead token) fails startup. The adapter is not covered by tests and was never run against live Twitch.
- Not done, belongs to later tickets: `command_invocations` (story 63; record in `runChatCommand`, which knows command, caller and whether permitted), `connection_events` (story 62; hooks are the `onUserSocketReady`/`onUserSocketDisconnect` log lines in the adapter).
- Seen once: a test file failed with "Connection terminated unexpectedly" from `createEmptyDatabase()` right at the start of a run and passed on rerun; not reproduced in later full runs.

### From ticket 9 (Bot Admin management, branch `ticket-9`)

- `src/core/bot-admins.ts` (`createBotAdmins`) owns the `bot_admins` table and all rules. `add(actor, name)` / `remove(actor, name)` take `Actor = { kind: 'twitch_user', user } | { kind: 'operator' }`, resolve the name themselves (leading `@` stripped) and return an outcome (`added`, `already_admin`, `removed`, `not_admin`, `is_broadcaster`, `unknown_user`, `not_allowed`) plus the resolved `user`. Ticket #10 (Operator DMs): call these with `{ kind: 'operator' }` and only word the reply; `botAdmins` is a local in `createCore`. The operator path is implemented but has no test yet (nothing can drive a Discord DM until #10); #10 must cover it.
- Table: `twitch_user_id` (PK, FK to `users`), `added_by` (`'twitch_user' | 'operator'`, plain text, no check constraint), `added_by_user_id` (nullable FK to `users`), `added_at`. The Broadcaster has no row. No name-only rows: an imported admin name that does not resolve cannot be a Bot Admin and should be skipped by the import (deviation from the spec's "keep the lowercase name"). The import can write `added_by` = a new value such as `'import'` (widen the type in `src/db/schema.ts`); the target must exist in `users` first (`people.remember`).
- Migration is `0004_bot_admins`. Ticket #4 probably also took `0004_*`; the keys differ so both can coexist, renumber on merge if wanted.
- Permission levels are now `anyone | bot_admin | broadcaster`; `bot_admin` reads the database on every check via `botAdmins.isBotAdmin(userId)`.
- Commands are now built by `createChatCommands({ permissions, botAdmins })` in `src/core/commands/index.ts` (returns the runner; replaces `runChatCommand`); add dependencies to `CommandDeps`. Factory example: `commands/admins.ts`.
- Port `TwitchUsers.lookupByLogin` (`ports.twitchUsers`): the real one is `twitch.users` on the Twitch adapter (Helix `getUserByName`, never run live); with `TWITCH_ENABLED=false` it always returns null. `isTwitchLogin` in `src/core/twitch.ts` is the malformed-login check. Fake: `app.fakes.twitchUsers.add(...users)`, `.known` (mutable array; edit to rename or delete accounts), `.lookups` (logins that reached "Helix"). Nobody exists until added, including `BROADCASTER`.
- A Helix failure during lookup rejects `handleChatMessage` (the adapter logs it); the caller gets no chat reply.
- `!deladmin` falls back to the stored `users.login` of an existing Bot Admin when Helix finds no account by that name, so a deleted or suspended admin can still be removed.

### From ticket 4 (Manual Generation happy path, branch `ticket-4`)

- Recipes are in the repo `CLAUDE.md` (Generation service, Trigger kind, reacting to finished Generations, Generation tests).
- `core.generations` is the `GenerationService` (`src/core/generation/service.ts`): `submit(trigger) -> { status: 'accepted', generationId }` resolves once the pending row is written; the work runs in the background. `subscribe(listener)` gets a `FinishedGeneration` (`id`, `trigger`, `subjectName`, `recipient`, `style`, `theme`, `result: { status: 'succeeded', imageId, imageUrl, deliverySeq } | { status: 'failed' }`). Tests must `await app.idle()` after triggering.
- `Trigger` is a union with one member, `ManualTrigger { kind: 'manual', source: 'twitch' | 'discord', name, style, requester: TwitchUser | null }`. `submit` strips a leading `@`, looks the name up through `ports.twitchUsers`, remembers a found account and stores it as Recipient; the Subject Name is the name as typed. #6: add subscription members and their branch in `submit` (the columns `twitch_message_id` unique, `gifter_user_id`, `community_gift_id`, `sub_tier`, `months` already exist and are unused). #7: add the Opt-out check in `submit` and widen `Submission` with a skipped status; `!aisweatling` (`commands/aisweatling.ts`) currently ignores the return value. #10: submit with `source: 'discord'`, `requester: null`, and match replies by `generationId` or `trigger`.
- #8: Meaning and Theme come from the `interpretation` function at the top of `createGenerationService` (returns nulls today); the prompt builder already takes `meaning` and `theme`, and `theme` is stored on the Generation row.
- #5: only one Attempt is made (`run` in `service.ts` calls `attempt(job, 1)`); a failed Attempt fails the Generation. `buildPrompt` has no retry flag yet. The Attempt row is inserted when the Attempt ends, not when it starts. The rate limit counts Attempt starts (sliding 60 s window), so a Retry should go back through `queue.schedule`. `generations.stop()` only drops Generations waiting for the limit; ones in flight keep running and nothing waits for them at shutdown. Resume needs to rebuild the in-memory `Job` (trigger, recipient, requester) from the row. `MAX_RETRIES` is not passed to the core yet.
- Upload: `ImageHost.upload(bytes, metadata) -> { imageId }`, `ImageHost.url(imageId)`. The Cloudflare adapter picks a fresh random ID per call (so an in-place upload retry cannot hit a duplicate-ID error) and the link is `${CLOUDFLARE_IMAGES_URL}/${imageId}.png` as in the old bot. Metadata is `{ generationId }`.
- Tables (migration `0005_generations`): `generations` and `attempts`. `generations.delivery_seq` (unique, null until success) is taken from sequence `generation_delivery_seq` inside a transaction holding `pg_advisory_xact_lock(7364001)`; #12/#13 page and replay by it. `generations.style` holds the Style keyword and is nullable for imports. User ID columns are foreign keys to `users`: `people.remember` the person first (the import too). `attempts`: `text_ms`/`image_ms`/`upload_ms`, `text_/image_` `input_tokens`/`output_tokens`, `outcome`, `failure_stage` (`text|image|upload`), `failure_reason` (error message; the OpenAI adapter prefixes the API error code, e.g. `moderation_blocked: ...`).
- Twitch chat replies for Generations are in `src/core/announcer.ts` (a subscriber; handles only Manual Generations from Twitch, never muted). #6 adds subscription Announcements and Mute there; no `announcements` table exists yet.
- The OpenAI and Cloudflare adapters are not covered by tests and were never run live. The text call sets no `max_output_tokens` and no `temperature`. Constructing them makes no network call, so no `*_ENABLED` switch was needed.
- An unknown Style word after the name silently means a random Style (old behaviour). `!aisweatling` takes only the first word as the name and the second as the Style.
- A Helix failure during the name lookup rejects `submit` (no row, no reply), same as for the admin commands.

### From ticket 12 (HTTP read API, branch `ticket-12`) — early note for #13

- The JSON shape of a Sweatling is `Sweatling` in `src/core/sweatling.ts` (`id`, `deliverySeq`, `imageUrl`, `subjectName`, `recipient: {id, login, displayName} | null`, `triggerKind`, `theme`, `style`, `completedAt` ISO string). Same file: `sweatlingRows(db)` (Kysely query for succeeded Generations joined to the Recipient, aliases `g` and `u`; add `.where('g.delivery_seq', '>', cursor).orderBy('g.delivery_seq').limit(n)`) and `toSweatling(row, ports.imageHost)`. #13 must push exactly this shape: for a live push read the row by `g.id` after success (a `FinishedGeneration` lacks `completedAt`), for replay query by `g.delivery_seq`.

### From ticket 6 (Subscription Triggers, branch `ticket-6`)

- `Trigger` is now `ManualTrigger | SubscriptionTrigger`. Code that reads `trigger.name`, `trigger.style` or `trigger.requester` must narrow on `trigger.kind === 'manual'` first (listeners from #10/#13 and resume in #5 may need this on merge). `SubscriptionTrigger` (`src/core/generation/subscription.ts`): `kind` = the notice type (also `generations.trigger_kind`), `source: 'twitch'`, `messageId`, `recipient` (null only for an anonymous mass gift, Subject Name "Anonymous"), `gifter`, `communityGiftId`, `subTier`, `months`.
- `Submission` gained `{ status: 'duplicate' }` (insert with `on conflict (twitch_message_id) do nothing`); a redelivery is dropped whatever the first Generation's status.
- #7: the rules are `decideTrigger(notice)` (pure, same file), called from `handleChatNotice` in `core.ts`. Add `opted_out` / `banned_gifter` to `SkipReason` and pass the stored facts in as a second argument; the skip branch in `handleChatNotice` currently only logs, write `skipped_triggers` there. Existing reasons: `anonymous_gifter` (anonymous `sub_gift`), `anonymous_chatter` (defensive: a non-gift notice with no chatter). No migration was needed; 0007 is unused.
- #11: subscription Announcements to Twitch leave only through `announceSubscription` in `src/core/announcer.ts` (success and failure); check Mute and write the `announcements` row there. Texts are the old bot's, including its `dnkLove` emote, with `@login` of the Recipient (`@Anonymous` for an anonymous mass gift).
- #5: to rebuild a subscription `Job` from a row, `trigger_kind` + `twitch_message_id`, `recipient_user_id`, `gifter_user_id`, `community_gift_id`, `sub_tier`, `months` are everything `SubscriptionTrigger` holds; the announcer needs `kind` and `recipient.login`.
- Stored Gifter: `sub_gift` = the chatter; `community_sub_gift` and `pay_it_forward` = the chatter, who is also the Recipient (null for an anonymous mass gift). The original gifter of `gift_paid_upgrade` / `pay_it_forward` / gifted `resub` is still not mapped by the adapter and not stored. `months` is stored only for `sub` and `resub`; `sub_tier` is null for `gift_paid_upgrade` and `pay_it_forward` (Twitch sends none).
- Not confirmed against a live `channel.chat.notification` (no live access; issue #6 has no comment about it). The adapter's getters all exist in Twurple 8.2.0's types. Unconfirmed live: what `chatter_user_id/login/name` hold when `chatter_is_anonymous` is true (the adapter drops them); that `sub_gift.community_gift_id` equals `community_sub_gift.id`; that `message_id` is identical on a redelivery and distinct per `sub_gift` of a mass gift; arrival order of the mass-gift notice and its `sub_gift`s (nothing depends on it); that anonymous mass gifts deliver their `sub_gift`s with `chatter_is_anonymous` true; `sub.duration_months` / `resub.cumulative_months` semantics; that `source_broadcaster_user_id` is null outside shared chat.
- Endpoints (documented in `README.md`): `GET /sweatlings?limit=&before=` (recent; `{ sweatlings, nextCursor }`, newest first by `delivery_seq`, `before` = previous `nextCursor`, limit 1..100, default 50), `GET /sweatlings/:id` (Generation ID), `GET /users/:idOrLogin/sweatlings` (same paging; matches `users.twitch_user_id` or current login, case-insensitive, plus name-only Generations whose `subject_name` equals the value; unknown person = 200 with an empty list). Reads go through `core.sweatlings` (`src/core/sweatling-reader.ts`: `byId`, `recent`, `forPerson`).
- HTTP routing changed: a route is now a `Route` (`src/adapters/http/route.ts`: `path` with `:param` segments, `handler(core, { params, query })`), kept in lists per area (`sweatling-routes.ts`) and spread into `routes` in `server.ts`. #14: add `stats-routes.ts` the same way. The server answers `OPTIONS` with 204, any method but GET/HEAD with 405, and puts `access-control-allow-origin: *` on every response. #13: the WebSocket upgrade does not pass through this handler; `server.ts` was edited around `handle` and `routes`, expect a small merge conflict there.
- Import ticket: lists are ordered by `delivery_seq`, so imported Generations must get `delivery_seq` from `generation_delivery_seq` in upload-time order (oldest first, under the advisory lock), with `status = 'succeeded'`, `image_id` and `completed_at` set, or they are invisible to HTTP and WebSocket. `completedAt` in the JSON falls back to `created_at`.
- `!myai` still links to the website by login; nothing here changes that.

### From ticket 8 (Meanings and Theme, branch `ticket-8`)

- Recipes are in the repo `CLAUDE.md` (Settings, Meanings, Meaning and Theme of a Generation).
- `settings` table (migration `0008_settings`): one row, inserted by the migration, columns `singleton` (boolean PK, check true), `theme` (nullable text), `theme_updated_at`. #11 (Mute): add a migration with `muted boolean not null default false` (plus `muted_updated_at` if wanted), the column on `SettingsTable`, and `muted()` / `setMuted()` on `Settings` in `src/core/settings.ts`; only ever `update`, never insert. `settings` is a local in `createCore` and already in `CommandDeps`.
- `meanings` table (migration `0008_meanings`; both keys use the reserved number 0008): `id`, `twitch_user_id` (unique, FK to `users`, nullable), `name` (unique, lowercase, nullable), `meaning`, `set_by_user_id` (nullable), `set_at`; a check constraint allows exactly one of `twitch_user_id` and `name`. Import: `people.remember` a resolved account and write an ID-keyed row, otherwise a row with the lowercase name; `set_by_user_id` null.
- Lookup (`meanings.find(name, account)`): the account's own row wins; otherwise a row under the lowercase name still applies (a Meaning set before the name was an account, or imported). `set` on a resolved name deletes that leftover name row. A Meaning keyed by ID follows a rename and is not inherited by whoever takes the old login.
- A Meaning whose account no longer exists on Twitch cannot be removed with `!delmeaning` (the name no longer resolves and there is no fallback to `users.login`); it is harmless because it can no longer match anyone.
- Generation service: `GenerationDeps.interpretation(subjectName, recipient)` (built in `core.ts` from `createInterpretation` in `src/core/generation/interpretation.ts`) returns `{ meaning, theme }`. It is called once in `submit`; both are on the in-memory `Job` and only `theme` is on the `generations` row. #5: every Attempt must reuse `job.meaning` / `job.theme` (the ticket requires Retries to receive both; no test covers that yet because Retries did not exist on this branch: add one with the Retry tests). On resume after a restart, take `theme` from the row and call `interpretation` (or `meanings.find`) again for the Meaning.
- For subscription Generations the Subject Name is the Recipient's display name, so the Meaning is found by the Recipient's ID; "Anonymous" would match a name-keyed Meaning `anonymous`.
- Replies follow the old bot. `!getmeaning` for a name without a Meaning answers `<name> means '<name>' dnkNoted`, as the old bot did (its lookup returned the name itself). Names are echoed as typed, without a leading `@`. The Theme has no length limit beyond Twitch's message length.

### From ticket 10 (Discord announcements and Operator interface, branch `ticket-10`)

- Recipes are in the repo `CLAUDE.md` (Discord, Operator command, Discord wording for a Trigger kind).
- Core: `src/core/discord.ts` (`createDiscordInterface`) is all Discord behaviour. In: `core.handleDiscordDm({ authorId, text })`. Out: port `ports.discord` with `post(channelId, text)` and `dm(userId, text)`; the core loops over the channels itself, so each channel is one destination. `CoreDeps` gained `discord: { channelIds, operatorId }`.
- Tests: `await app.discord.dm(OPERATOR_DISCORD_ID, '!cmd …')` (`test/harness/discord.ts`, also `DISCORD_CHANNELS`); sent messages are `app.fakes.discord.posts` (`{ channelId, text }`) and `app.fakes.discord.dms` (`{ userId, text }`); `app.fakes.discord.failNext()` fails one send. `app.fakes.twitchUsers.failNext()` (new) fails one Helix lookup.
- Every succeeded Generation is posted to every channel, whatever its Trigger and regardless of Mute; failed ones are not posted. A failed send is logged and the other channels still get theirs.
- #11 (`announcements` table): Discord sends are not recorded yet. The single exit is `postToChannels` in `src/core/discord.ts`; it would need the Generation passed in, since `!announce` uses it too.
- #7 (Opt-out): `Submission` already has `{ status: 'skipped'; reason: 'opted_out' }`, and `!generateimage` already answers "<name> has opted out of Sweatlings." for it. Return that from `submit` and no Discord change is needed; nothing produces it yet, so it has no test. Add the test with #7.
- `!generateimage` replies come from the Generation listener (matched on `trigger.source === 'discord'`), not from state kept by the command, so a Generation resumed after a restart (#5) still answers the Operator, provided the rebuilt Trigger keeps `source: 'discord'`.
- Deviation from the old bot: `!generateimage` no longer takes the Broadcaster's name as its first word (ADR 0001); every word is a name.
- Operator replies are private messages to `DISCORD_ADMIN_USER_ID`, not Discord "replies" to the command message.
- New config key `DISCORD_ENABLED` (default true); `validEnv()` sets it to `false`.
- Adapter `src/adapters/discord.ts` (discord.js 14): logs in in the background, retries a failed login every 30 s, never fails startup; sends reject while not connected (the core logs them). Checked with no network (login fails, process stays up, stop is clean); never run against live Discord, so receiving DMs, `users.send` and channel posts are unverified. A wrong ID in `DISCORD_CHANNELS` is logged as an error once connected.
- Not done: `connection_events` for Discord (the hooks are the `Shard*` log lines in the adapter) and `command_invocations` for Operator commands; neither table exists yet.

### From ticket 5 (Retries and resilience, branch `ticket-5`)

- Details are in the repo `CLAUDE.md` under "Attempts, Retries and resume".
- `CoreDeps`/`GenerationDeps` have `maxAttempts` (= `MAX_RETRIES`, total Attempts including the first); `bootApp({ maxAttempts })` defaults to 3, so a single scripted failure no longer fails a Generation: use `bootApp({ maxAttempts: 1 })` or script a failure per Attempt (the upload needs 3 `failNext()` per Attempt).
- `core.start()` resumes pending Generations no older than 10 minutes. `restoreTrigger` in `src/core/generation/service.ts` rebuilds the Trigger from the `generations` row (Manual and subscription Triggers are covered). Anything a later ticket adds to a Trigger that listeners or the pipeline need must be stored on the row and restored there. A Discord Manual Generation resumes with `source: 'discord'`, `requester: null`; a listener that matches replies by an in-memory map of `generationId` will not recognise it after a restart.
- Generations failed at startup (older than 10 minutes, no Attempts left, row cannot be rebuilt) are not told to subscribers, so nobody gets an apology for them: the Twitch chat port rejects sends until the adapter has started, which is after `core.start()`.
- #8: `resume()` takes the Theme from the row and asks `interpretation(subjectName, recipient)` again for the Meaning; keep that signature or adjust the call.
- #7: resume does not re-check Opt-outs; a Generation accepted before the Opt-out is still made.
- #10: `generations.submit` rejects with `RecipientLookupError` (exported from `service.ts`, has `subjectName`) when Helix fails; catch it and DM a reply, as `commands/aisweatling.ts` does for chat. Admin commands (`!addadmin`, `!deladmin`) still give no reply on a Helix failure.
- On a Retry the core strips the Subject Name (whole word, any case, with surrounding double quotes) from the text model's answer before the image call; the stored `attempts.prompt` is the stripped one. A name that is also an ordinary word (e.g. "Blue") is stripped too.
- Upload tries within an Attempt are immediate (no delay between them).
- In-flight Generations are still not awaited at shutdown; in production they stay pending and are resumed. In a test, `app.restart()` while one is in flight would run it twice.
- Under heavy machine load (several suites at once) unrelated tests hit the 20 s timeout or the Postgres container health check; rerun before suspecting the code.
