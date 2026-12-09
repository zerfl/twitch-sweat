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

## Authorize the bot account

The bot reads chat over EventSub and writes through the chat API, which needs a user token for the bot account with `user:read:chat`, `user:write:chat` and `user:bot`. Once per install (and again if the token is ever revoked):

```sh
docker compose run --rm app node src/scripts/twitch-authorize.ts          # prints the URL to open as the bot account
docker compose run --rm app node src/scripts/twitch-authorize.ts <code>   # stores the token in the database
docker compose restart app
```

Outside Docker: `pnpm twitch:authorize [code]`. From then on the token is refreshed and kept in the `twitch_tokens` table; `TWITCH_ACCESS_TOKEN` and `TWITCH_REFRESH_TOKEN` only seed an empty table.

## WebSocket

Public and read-only, on the HTTP port: `ws://<host>:<HTTP_PORT>/ws`. Every message is a JSON text frame.

```json
{ "type": "sweatling", "seq": 42, "sweatling": { "id": 57, "subjectName": "cheese_wizard", "recipient": { "id": "2001", "login": "cheese_wizard", "displayName": "Cheese_Wizard" }, "imageUrl": "https://…/….png", "style": "pixel", "theme": null, "trigger": "manual", "source": "twitch", "createdAt": "2026-01-01T00:00:00.000Z" } }
{ "type": "too_far_behind", "replayLimit": 100 }
{ "type": "live", "seq": 42 }
```

- `sweatling`: one per succeeded Generation. `seq` is the delivery sequence: it only grows, in the order Generations succeed, and is not the Generation ID (`sweatling.id`). `recipient` is null when the name is not a Twitch account.
- Reconnecting: remember the highest `seq` received and connect to `/ws?after=<seq>`. Everything newer is sent in order, read from the database, so it also covers a restart of the bot. Then comes `live`, then new Sweatlings as they succeed; none is skipped or sent twice.
- Without `after` nothing is replayed: `live` comes first and its `seq` is the newest sequence that exists.
- `too_far_behind`: more than `replayLimit` (100) Sweatlings are newer than `after`. None are replayed; `live` follows with the newest `seq`, and the connection delivers everything after that. Fetch the ones between your cursor and that `seq` over HTTP.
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

`TWITCH_ENABLED=false` runs the app without connecting to Twitch.
