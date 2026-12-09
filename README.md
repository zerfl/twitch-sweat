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

## Develop

Needs Node 24, pnpm and Docker.

```sh
pnpm install
pnpm test        # starts its own Postgres through Testcontainers
pnpm typecheck
pnpm dev         # runs src/main.ts with .env; DATABASE_URL must point at a reachable Postgres
```
