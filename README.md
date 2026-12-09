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
