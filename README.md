# Sweatling Bot

Rewards Twitch subscription activity in one channel with a generated avatar. Vocabulary is in `GLOSSARY.md`, decisions in `docs/adr/`, layout in `CLAUDE.md`.

## Run

```sh
cp .env.template .env   # fill it in; the app names any key it rejects
docker compose up -d --build
curl localhost:3000/health
```

On a swarm: `docker build -t twitch-sweat:latest .`, then `docker stack deploy -c compose.yaml sweatling`. Stack deploy does not read `.env` for the published port; export `HTTP_PORT` to change it from 3000.

Migrations are applied on every start. Postgres data lives in the `postgres-data` volume.

## HTTP API

Public, read-only, unauthenticated JSON, readable from any origin (CORS `*`).

| Request                                           | Answer                                                               |
| ------------------------------------------------- | -------------------------------------------------------------------- |
| `GET /sweatlings?limit=&before=`                  | Recent Sweatlings, newest first: `{ sweatlings: [...], nextCursor }` |
| `GET /sweatlings/:id`                             | One Sweatling by Generation ID, or 404                               |
| `GET /users/:idOrLogin/sweatlings?limit=&before=` | A person's Sweatlings, newest first, same paging                     |
| `GET /health`                                     | `{ status, app, database }`; 503 when the database is down           |

- Paging: `limit` is 1 to 100 (default 50). Pass a page's `nextCursor` as `before` to get the next older page; `nextCursor` is `null` on the last one.
- `:idOrLogin` is a Twitch user ID or a current login (any case). Sweatlings made for a name that was not a Twitch account are found under that name. Someone unknown gets an empty list.
- Only finished Sweatlings are served; pending and failed Generations never appear.
- Errors are `{ error }` with status 400 (`bad_request`, with a `message`), 404 (`not_found`), 405 or 500.

A Sweatling:

```json
{
	"id": 42,
	"deliverySeq": 40,
	"imageUrl": "https://imagedelivery.net/…/….png",
	"subjectName": "Cheese_Wizard",
	"recipient": { "id": "2001", "login": "cheese_wizard", "displayName": "Cheese_Wizard" },
	"triggerKind": "manual",
	"theme": null,
	"style": "pixel",
	"completedAt": "2026-03-04T05:06:07.000Z"
}
```

`recipient` is `null` when the name is not a known Twitch account. `deliverySeq` is the order in which Sweatlings were finished, which is what lists are sorted by; `id` is not in that order.

## Authorize the bot account

The bot reads chat over EventSub and writes through the chat API, which needs a user token for the bot account with `user:read:chat`, `user:write:chat` and `user:bot`. Once per install (and again if the token is ever revoked):

```sh
docker compose run --rm app node src/scripts/twitch-authorize.ts          # prints the URL to open as the bot account
docker compose run --rm app node src/scripts/twitch-authorize.ts <code>   # stores the token in the database
docker compose restart app
```

Outside Docker: `pnpm twitch:authorize [code]`. From then on the token is refreshed and kept in the `twitch_tokens` table; `TWITCH_ACCESS_TOKEN` and `TWITCH_REFRESH_TOKEN` only seed an empty table.

## Import the old bot's data

Once, before the new bot goes live: brings the old bot's Sweatlings (the images on Cloudflare whose metadata names this Broadcaster, test images left out) and its settings (Opt-outs, Meanings, this Broadcaster's Banned Gifters and Theme, the Bot Admins) into the database.

```sh
# the old bot's data directory (ignore.json, meanings.json, bannedGifters.json, themes.json) is mounted read-only
docker compose run --rm -v /path/to/old/data:/old-data:ro app \
  node src/scripts/import.ts /old-data --admins login1,login2 --dry-run
```

Outside Docker: `pnpm import:old-data /path/to/old/data --admins login1,login2 --dry-run`.

- `--dry-run` prints the summary of what would be imported and writes no data. Read it, then run the same command without it.
- `--admins` is the old `TWITCH_ADMINS` list. A name that is no longer a Twitch account cannot be a Bot Admin and is listed in the summary.
- `--broadcaster <login>` is only needed if the channel was renamed: the old bot stored the Broadcaster's login, and by default the current login of `TWITCH_BROADCASTER_ID` is used.
- It needs `DATABASE_URL`, `TWITCH_BROADCASTER_ID`, `TWITCH_CLIENT_ID`, `TWITCH_CLIENT_SECRET`, `CLOUDFLARE_ACCOUNT_ID` and `CLOUDFLARE_API_TOKEN` (the token must be allowed to read Images). The bot account does not have to be authorized.
- The database is checked first, and pending migrations are applied, also on a dry run. Everything else is written in one transaction: a failed run leaves nothing behind.
- Names are resolved to Twitch accounts. An Opt-out, Banned Gifter or Meaning whose name is no longer an account is kept under the name, and such an Opt-out still blocks whoever uses that name.
- Running it again adds nothing. What is already in the database wins: an existing Theme or Meaning is not replaced, and an Opt-out someone removed in the new bot comes back if the import is run afterwards, so do not run it again once the bot is in use.
- Run it before the bot makes its first Sweatling. Lists are ordered by when a Sweatling was finished or imported, so Sweatlings imported later would be listed as newer than ones the new bot already made.

## WebSocket

Public and read-only, on the HTTP port: `ws://<host>:<HTTP_PORT>/ws`. Every message is a JSON text frame.

```json
{ "type": "sweatling", "seq": 40, "sweatling": { "id": 42, "deliverySeq": 40, "imageUrl": "…", "subjectName": "Cheese_Wizard", "…": "…" } }
{ "type": "too_far_behind", "replayLimit": 100 }
{ "type": "live", "seq": 40 }
```

- `sweatling`: one per succeeded Generation; `sweatling` is the same object the HTTP API serves. `seq` is its `deliverySeq`: it only grows, in the order Generations succeed, and is not the Generation ID (`sweatling.id`).
- Reconnecting: remember the highest `seq` received and connect to `/ws?after=<seq>`. Everything newer is sent in order, read from the database, so it also covers a restart of the bot. Then comes `live`, then new Sweatlings as they succeed; none is skipped or sent twice.
- Without `after` nothing is replayed: `live` comes first and its `seq` is the newest sequence that exists.
- `too_far_behind`: more than `replayLimit` (100) Sweatlings are newer than `after`. None are replayed; `live` follows with the newest `seq`, and the connection delivers everything after that. Fetch the ones between your cursor and that `seq` from `GET /sweatlings`.
- A `live.seq` lower than the cursor sent means the server has less than the client thought (a reset database); continue from `live.seq`.
- `after` must be a whole number; anything else is refused with HTTP 400. Anything a client sends after connecting is ignored (frames over 1 KiB close the connection).
- The server pings every 30 s and drops a client that has not answered by the next ping. Browsers and most libraries answer automatically.

## Develop

Needs Node 24, pnpm and Docker.

```sh
pnpm install
pnpm test        # starts its own Postgres through Testcontainers
pnpm typecheck
pnpm db:up       # starts the stack's Postgres, reachable from the host on 127.0.0.1:5432
pnpm dev         # runs src/main.ts with .env
```

`DATABASE_URL` in `.env` names the host the app reaches Postgres on: `localhost` when running on the host like this, `postgres` when the app runs inside the stack.

`TWITCH_ENABLED=false` runs the app without connecting to Twitch, `DISCORD_ENABLED=false` without connecting to Discord.
