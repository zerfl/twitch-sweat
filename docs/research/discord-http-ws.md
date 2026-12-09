# Discord, HTTP and WebSocket

Verified 2026-12-09: `discord.js` **14.28.1** (typings; snippet typechecks, not run against Discord), `fastify` **5.12.8**, `@fastify/websocket` **11.3.8**, `ws` **8.23.2**, `@types/ws` 8.18.2, `pino` 10.4.0 (the Fastify snippets were run on Node 24).

## discord.js 14

```ts
import { Client, Events, GatewayIntentBits, Partials } from 'discord.js';

const client = new Client({
	intents: [GatewayIntentBits.Guilds, GatewayIntentBits.DirectMessages],
	partials: [Partials.Channel],
});

client.on(Events.MessageCreate, async (message) => {
	if (message.author.bot || message.inGuild()) return; // DMs only
	if (message.author.id !== operatorId) {
		await message.reply(NOT_MONITORED);
		return;
	}
	const text = message.content; // '!generateimage a b'
	await message.reply({ content: '...', allowedMentions: { repliedUser: false } });
});

const ready = new Promise<void>((resolve) => client.once(Events.ClientReady, () => resolve()));
await client.login(token);
await ready;
// shutdown: await client.destroy()
```

- Intents: `Guilds` (resolve and post to guild channels) and `DirectMessages` (receive DMs). `Partials.Channel` is **required** for DM `messageCreate`: DM channels are not cached at startup and discord.js drops the event without it. The old bot also listed `Partials.Message`; it is only needed for events about uncached messages (edits, deletes), not for `messageCreate`.
- `MessageContent` (privileged) is not needed: Discord always includes content in DMs to the bot. Guild message content is never read here. (Discord platform rule, from the developer docs, not re-fetched today.)
- `Events.ClientReady` is the string `'clientReady'` in 14.28 (the old `'ready'` name is gone from the enum). Always use the `Events` constants.
- Replying per name as each Manual Generation finishes: keep the `message` (or `message.channel`) and call `message.reply(...)` / `message.channel.send(...)` later; several replies to one message are fine.

Posting to channels by ID:

```ts
const channel = await client.channels.fetch(id); // cache first, then REST; rejects for unknown/forbidden IDs
if (!channel?.isSendable()) throw new Error(`channel ${id} is not sendable`);
await channel.send({ content }); // max 2000 characters
```

- `isSendable()` is the type guard that makes `.send` available; `fetch` returns `Channel | null`.
- Resolving `DISCORD_CHANNELS` once after ready and failing loudly on a bad ID surfaces misconfiguration at startup. A failed `send` later (missing permission, channel deleted) rejects with `DiscordAPIError` (`.code`, `.status`; class from memory, fields not re-checked); record the Announcement as `failed`.
- Image links in `content` are unfurled by Discord; no embed building is needed (the old bot sent plain content).

Connection hooks for `connection_events`:

| Event                      | Args                                                                                                                          |
| -------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| `Events.ShardReady`        | `(shardId, unavailableGuilds)`                                                                                                |
| `Events.ShardDisconnect`   | `(closeEvent, shardId)`; `closeEvent.code`. Per the discord.js docs (from memory) fired when the shard will **not** reconnect |
| `Events.ShardReconnecting` | `(shardId)`                                                                                                                   |
| `Events.ShardResume`       | `(shardId, replayedEvents)`                                                                                                   |
| `Events.ShardError`        | `(error, shardId)`                                                                                                            |
| `Events.Error`             | `(error)`; without a listener an emitted error crashes the process                                                            |

Reconnecting is automatic. A bot without sharding has one shard, ID 0.

## HTTP + WebSocket: Fastify with `@fastify/websocket`

Recommendation: Fastify plus `@fastify/websocket` rather than bare `ws`. It shares the port and the pino logger with the HTTP routes, closes sockets on `app.close()`, and gives tests in-process helpers (`app.inject`, `app.injectWS`) that need no listening port, which suits the concurrent-worktree rule. The socket handed to the handler is a plain `ws` `WebSocket`.

Dependencies: `fastify`, `@fastify/websocket`, and dev `@types/ws`. `@fastify/websocket` depends on `ws` but **not** on `@types/ws`, so without it the socket types are missing. Add `ws` itself as a direct dependency only if code imports from `'ws'` (pnpm does not expose transitive packages).

```ts
import Fastify from 'fastify';
import websocket from '@fastify/websocket';

const app = Fastify({ loggerInstance: logger });     // an existing pino instance; `logger: true` creates one
await app.register(websocket, { options: { maxPayload: 1024 } });

app.get('/health', async () => ({ ok: true }));

app.get<{ Params: { id: string } }>('/sweatlings/:id', async (req, reply) => {
  if (!/^\d+$/.test(req.params.id)) return reply.code(400).send({ error: 'bad id' });
  return { ... };                                     // returned objects are sent as JSON
});

app.get<{ Querystring: { after?: string } }>('/ws', { websocket: true }, (socket, req) => {
  const after = req.query.after;                      // '/ws?after=41' -> '41'; absent -> undefined
  if (after !== undefined && !/^\d+$/.test(after)) { socket.close(1008, 'bad cursor'); return; }
  socket.on('close', () => unsubscribe());
  socket.on('error', () => unsubscribe());
  // subscribe to live outcomes, then replay rows with id > after from the database
});

await app.listen({ port, host: '0.0.0.0' });          // 0.0.0.0 is required inside Docker; default is localhost only
// shutdown: await app.close()
```

Confirmed by running it:

- The handler signature is `(socket, request)`; the query string is parsed like any route (`req.query.after`).
- A client connecting with `?after=abc` receives close code 1008 and the reason text. A plain HTTP GET to the WebSocket route answers 404.
- `app.websocketServer.clients` is the set of open sockets (a `ws` server), usable for broadcast; an own `Set` per subscription works too. Check `socket.readyState === socket.OPEN` before `send`.
- `app.close()` closes connected sockets (clients saw close code 1005) and stops the server.
- Node 24 has a global `WebSocket` client (browser-style `addEventListener('message', ev => ev.data)`); it worked against the server, so smoke scripts need no client library.
- `port: 0` picks a free port; read it from `app.server.address()`.

Rules that bite:

- **Attach `socket.on('message' | 'close')` synchronously**, before the first `await` in the handler; messages arriving during an await are otherwise lost (plugin README).
- Register the plugin **before** declaring websocket routes.
- A handler that throws or rejects goes to the plugin's `errorHandler`; the default logs and `socket.terminate()`s (abrupt, no close frame). Catch in the handler and `socket.close(1011)` for a clean close.
- Replay race: subscribe to live events first and buffer them, then read the backlog from the database, then flush the buffer skipping IDs already sent. Reading first and subscribing second loses whatever finishes in between. See the cursor caveat in `db.md` (IDs are assigned at creation, Generations finish out of order).
- IDs go over the wire as strings (bigint comes back from `pg` as a string; see `db.md`).
- `socket.send` takes a string or Buffer: `JSON.stringify` yourself. Nothing pings by default; if a proxy idles connections out, send `socket.ping()` on an interval.

Testing without a port:

```ts
await app.ready();
const res = await app.inject({ method: 'GET', url: '/sweatlings/12' }); // res.statusCode, res.json()

const received: string[] = [];
const ws = await app.injectWS(
	'/ws?after=7',
	{},
	{
		onInit: (w) => w.on('message', (d) => received.push(d.toString())),
	},
);
```

- `injectWS(path, upgradeContext?, { onInit, onOpen })` resolves with a connected `ws` client. Messages the server sends immediately on connect (a replay) arrive **before** the promise resolves: listeners attached afterwards miss them (observed). Attach them in `onInit`.
- `app.inject` and `injectWS` need `await app.ready()` (or a prior `listen`), not a listening socket.
- `await app.close()` in `afterAll`.
