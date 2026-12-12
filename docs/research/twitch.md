# Twitch: Twurple 8

Verified 2026-12-09 against installed `.d.ts`/JS of `@twurple/auth`, `@twurple/api`, `@twurple/eventsub-ws` **8.2.0** (all three same version; `@twurple/eventsub-base` comes transitively) and the Twitch reference pages. The snippets below typecheck under the repo's tsconfig rules. Nothing was run against live Twitch.

Not needed any more: `@twurple/easy-bot`, `@twurple/chat` (IRC).

## Auth: RefreshingAuthProvider with tokens in Postgres

```ts
import { RefreshingAuthProvider, type AccessToken } from '@twurple/auth';

const authProvider = new RefreshingAuthProvider({ clientId, clientSecret });
authProvider.onRefresh(async (userId, token) => {
	await saveToken(userId, token);
});
authProvider.onRefreshFailure((userId, error) => {
	/* log; token is dead, re-authorize */
});
const botUserId = await authProvider.addUserForToken(stored); // validates, returns the user ID
// or, when the ID is already stored: authProvider.addUser(botUserId, stored)  (sync, no network)
```

`AccessToken` is exactly what to persist (one row in `twitch_tokens`):

```ts
interface AccessToken {
	accessToken: string;
	refreshToken: string | null;
	scope: string[];
	expiresIn: number | null; // seconds
	obtainmentTimestamp: number; // epoch ms
}
```

- `addUser`/`addUserForToken` take `MakeOptional<AccessToken, 'accessToken' | 'scope'>`: `refreshToken`, `expiresIn`, `obtainmentTimestamp` are required keys. `addUser` throws if `refreshToken` is falsy.
- Seeding from env (`TWITCH_ACCESS_TOKEN`/`TWITCH_REFRESH_TOKEN`, only when the table is empty): pass `{ accessToken, refreshToken, expiresIn: 0, obtainmentTimestamp: 0 }`. It counts as expired, so the first use refreshes and fires `onRefresh`, which stores the real values.
- Refresh tokens from the authorization-code flow are reusable, but Twitch may rotate them: always store what `onRefresh` gives. The handler is not awaited by the library; catch errors inside it.
- Intents (third arg, e.g. `['chat']`) are not needed; everything below addresses the bot by user ID.

## One-time authorization (code flow)

Scopes: `user:read:chat user:write:chat user:bot`. With a **user** token Twitch only checks `user:read:chat` (EventSub chat topics) and `user:write:chat` (send). `user:bot` only matters for app-token sends/subscriptions; the spec requests it anyway.

1. Register a redirect URI on the app in the Twitch dev console (e.g. `http://localhost:3000`).
2. Open, logged in **as the bot account**:
   `https://id.twitch.tv/oauth2/authorize?response_type=code&client_id=<id>&redirect_uri=http://localhost:3000&scope=user%3Aread%3Achat+user%3Awrite%3Achat+user%3Abot&state=<random>&force_verify=true`
3. Twitch redirects to `http://localhost:3000/?code=...&scope=...&state=...` (code valid 10 minutes; nothing needs to listen there, copy the code from the address bar).
4. Exchange:

```ts
import { exchangeCode, getTokenInfo } from '@twurple/auth';
const token = await exchangeCode(clientId, clientSecret, code, 'http://localhost:3000'); // AccessToken
const info = await getTokenInfo(token.accessToken, clientId); // info.userId, info.userName, info.scopes
```

`exchangeCode` returns a complete `AccessToken` (timestamp filled in). A small script that prints the URL, reads the code and writes the row (or prints the two env values) is enough. `RefreshingAuthProvider.addUserForCode(code)` does the same if `redirectUri` is in its config. The device-code flow (`startDeviceCodeFlow`) also exists, but its refresh tokens are one-time-use and expire after 30 idle days; prefer the code flow.

## EventSub over WebSocket

```ts
import { ApiClient } from '@twurple/api';
import { EventSubWsListener } from '@twurple/eventsub-ws';

const api = new ApiClient({ authProvider });
const listener = new EventSubWsListener({ apiClient: api });

listener.onChannelChatMessage(broadcasterId, botUserId, (e) => { ... });
listener.onChannelChatNotification(broadcasterId, botUserId, (e) => { ... });
listener.start();   // sync; subscriptions may be registered before or after
listener.stop();    // sync
```

Signature for both: `(broadcaster: UserIdResolvable, user: UserIdResolvable, handler) => EventSubSubscription`. The second argument is the user whose token reads chat (the bot); the listener opens one socket per such user and subscribes with that user's token. Handlers are typed `=> void`; an async handler's rejection is not caught for you.

Connection hooks (each returns a listener object with `.unbind()`):

| Hook                          | Args                              | Use                                                  |
| ----------------------------- | --------------------------------- | ---------------------------------------------------- |
| `onUserSocketConnect`         | `(userId)`                        | socket open                                          |
| `onUserSocketReady`           | `(userId, sessionId)`             | welcome received, subscriptions follow               |
| `onUserSocketDisconnect`      | `(userId, error?)`                | `error` undefined = clean; library reconnects itself |
| `onSubscriptionCreateSuccess` | `(subscription, apiSubscription)` |                                                      |
| `onSubscriptionCreateFailure` | `(subscription, error)`           | wrong scopes/token show up **here**, not as a throw  |
| `onRevoke`                    | `(subscription, status)`          | Twitch revoked it (e.g. authorization removed)       |

Reconnects (including Twitch's `session_reconnect`) and re-subscribing are automatic. Events during a gap are lost (spec: Manual Generation is the remedy).

### `EventSubChannelChatMessageEvent` (getters)

`messageId`, `messageText`, `chatterId`, `chatterName` (login), `chatterDisplayName`, `broadcasterId`, `badges: Record<string,string>`, `hasBadge('broadcaster' | 'moderator' | ...)`, `parentMessageId`, `sourceBroadcasterId: string | null`, `isSourceOnly: boolean | null`.

Shared chat: `sourceBroadcasterId` is null outside a shared session. Ignore a message when `e.sourceBroadcasterId !== null && e.sourceBroadcasterId !== e.broadcasterId` (typed in a partner channel).

### `EventSubChannelChatNotificationEvent`

A union discriminated on `e.type` (the raw `notice_type`); `switch (e.type)` narrows. Common getters on every member:

`messageId` (raw `message_id`, the dedupe key), `chatterId`, `chatterName` (login), `chatterDisplayName`, `chatterIsAnonymous`, `broadcasterId`, `messageText` (the user's attached message, may be empty), `sourceBroadcasterId: string | null`, `sourceMessageId`.

Naming trap: Twitch's `*_user_login` is Twurple's `*Name`; Twitch's `*_user_name` is `*DisplayName`.

| `e.type`             | Extra getters                                                                                                                                                                                    |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `sub`                | `tier`, `isPrime`, `durationMonths`                                                                                                                                                              |
| `resub`              | `tier`, `isPrime`, `durationMonths`, `cumulativeMonths`, `streakMonths: number \| null`, `isGift`, `isGifterAnonymous: boolean \| null`, `gifterId/gifterName/gifterDisplayName: string \| null` |
| `sub_gift`           | `tier`, `durationMonths`, `cumulativeAmount: number \| null`, `recipientId`, `recipientName`, `recipientDisplayName`, `communityGiftId: string \| null`                                          |
| `community_sub_gift` | `id`, `amount` (raw `total`), `tier`, `cumulativeAmount: number \| null`                                                                                                                         |
| `gift_paid_upgrade`  | `isGifterAnonymous`, `gifterId/gifterName/gifterDisplayName: string \| null` (the original gifter)                                                                                               |
| `prime_paid_upgrade` | `tier`                                                                                                                                                                                           |
| `pay_it_forward`     | `isGifterAnonymous`, `gifterId/gifterName/gifterDisplayName: string \| null` (who gifted to the chatter originally)                                                                              |

- `tier` is `'1000' | '2000' | '3000'`. Prime is `tier '1000'` with `isPrime` true.
- In `sub_gift` and `community_sub_gift` the **Gifter is the chatter**: `chatterId`/`chatterName`/`chatterDisplayName`, and anonymity is `chatterIsAnonymous`. There is no `gifter*` getter on those two.
- `sub_gift.communityGiftId` equals the `id` of the `community_sub_gift` notice it belongs to; null for a single gift. Do not assume the `community_sub_gift` notice arrives before its `sub_gift`s (order not verified).
- What `chatterId`/`chatterName` contain when `chatterIsAnonymous` is true is **unverified**; branch on the flag, never on the name.
- Read from the types and docs, never checked against a live notice when the bot was written: that `message_id` is identical on a redelivery; that an anonymous mass gift delivers its `sub_gift`s with `chatterIsAnonymous` true; what `sub.durationMonths` and `resub.cumulativeMonths` count; that `sourceBroadcasterId` is null outside shared chat.
- Each notice has its own `messageId`; the mass-gift notice and each of its `sub_gift`s are separate messages.
- Other members of the union to ignore: `raid`, `unraid`, `announcement`, `bits_badge_tier`, `charity_donation`, `watch_streak`, and all `shared_chat_*`.

Shared chat: notices that happened in a partner channel arrive with `type` `shared_chat_sub`, `shared_chat_resub`, `shared_chat_sub_gift`, `shared_chat_community_sub_gift`, `shared_chat_gift_paid_upgrade`, `shared_chat_prime_paid_upgrade`, `shared_chat_pay_it_forward`, `shared_chat_raid`, `shared_chat_announcement`. Ignore with `e.type.startsWith('shared_chat_')`; a `default:` branch in the switch covers it too. Belt and braces: also drop when `sourceBroadcasterId` is non-null and differs from `broadcasterId`.

Mapping the event to a plain core-owned type inside the adapter keeps Twurple classes out of the core (their getters are not enumerable, so they do not serialise or spread).

## Sending chat

```ts
import { ChatMessageDroppedError } from '@twurple/api';

const sent = await api.asUser(
	botUserId,
	(ctx) => ctx.chat.sendChatMessage(broadcasterId, text, { replyParentMessageId }), // params optional
);
sent.id; // message ID
```

- **`asUser` is required.** `api.chat.sendChatMessage(broadcasterId, ...)` alone uses the _broadcaster's_ token, which this bot does not have, and throws "no token was found". Inside `asUser` the request goes out with the bot's token and `sender_id = botUserId`.
- When Twitch accepts the request but drops the message (`is_sent: false`), Twurple **throws `ChatMessageDroppedError`** (`.code`, `.message`); it does not return `isSent: false`. Codes include `msg_duplicate` (same text from the bot within 30 s), `slow_mode`, `followers_only_mode`, `subs_only_mode`, `emote_only_mode`, `user_timed_out`, `automod_held`.
- Max 500 characters; longer gets HTTP 422 (no truncation). Split or trim in the adapter.
- `for_source_only` is app-token only; do not send it.
- `sendChatMessageAsApp(user, broadcaster, message)` exists (app token, needs `user:bot` + `channel:bot` or mod); not needed here.

## Resolving users

```ts
const users = await api.users.getUsersByNames(logins); // HelixUser[]: .id, .name (login), .displayName
const users = await api.users.getUsersByIds(ids);
const one = await api.users.getUserByName(login); // HelixUser | null
```

- `getUsersByNames`/`getUsersByIds` send **one** request and do not chunk: split into batches of 100 yourself. An empty array returns `[]` without a request.
- Unknown, deleted and suspended accounts are simply absent from the result; match results back by lowercased `user.name`. Order is not guaranteed.
- "One malformed value fails the whole request" (HTTP 400). Made-up names (`!aisweatling`, old imported names) must be filtered before lookup, e.g. `/^[a-z0-9_]{1,25}$/i`, and treated as name-only when they do not match.
- These calls work with the app token (needs `clientSecret` in the auth provider) or the bot's user token; Twurple picks one automatically.
