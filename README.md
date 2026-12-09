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
