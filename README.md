# Sweatling Bot

Rewards Twitch subscription activity in one channel with a generated avatar. Vocabulary is in `GLOSSARY.md`, decisions in `docs/adr/`, layout in `CLAUDE.md`.

## Run

```sh
cp .env.template .env   # fill it in, with host `postgres` in DATABASE_URL
docker compose up -d --build
curl localhost:3000/health
```

On a swarm: `docker build -t twitch-sweat:latest .`, then `docker stack deploy -c compose.yaml sweatling`. Stack deploy does not read `.env` for the published port; export `HTTP_PORT` to change it from 3000.

The port is published on every interface. Behind a reverse proxy on the same host, set `HTTP_BIND=127.0.0.1` so only the proxy reaches it: Docker's published ports are not filtered by the host firewall.

Deploy a release on the host with `scripts/deploy.sh` (see Releases below).

Migrations are applied on every start. Postgres data lives in the `postgres-data` volume.

### Trigger kinds from the old bot's log

The first import can only say `subscribing`, `gifting` or `manual`. The old bot's `log.txt` names the event for most Sweatlings made since April 2024; this gives them the kind the new bot uses (`resub`, `sub_gift`, ...). Once, after the import above:

```sh
docker compose run --rm -v /path/to/old/data/log.txt:/old-log.txt:ro app \
  node src/scripts/import-trigger-kinds.ts /old-log.txt --broadcaster <login> --dry-run
```

Outside Docker: `pnpm import:trigger-kinds /path/to/log.txt --broadcaster <login> --dry-run`. Read the summary, then run it without `--dry-run`. It needs only `DATABASE_URL`.

- A Sweatling is changed only when the log's upload has its image ID, its name and its upload time, the log singles out one event for it, and that event fits the kind stored with the image. Everything else is left as it is and counted by reason in the summary.
- Only the Trigger kind of imported Sweatlings changes; nothing is added. Against the real data it changes 53,419 of 58,979 and takes a few seconds.
- Running it again changes nothing. To undo it, set `sub`, `resub`, `sub_gift`, `gift_paid_upgrade` and `prime_paid_upgrade` back to `subscribing`, and `community_sub_gift` and `pay_it_forward` back to `gifting`, where `source` is `import`.
- How the log is read, and why, is in `docs/research/old-bot-log.md`.

## API documentation

The bot documents itself: `/docs` (also `/`) is the reference for the HTTP API and the WebSocket, with a guide, a client library (`/sweatling-client.js`) and runnable examples (`/examples/...`). `/openapi.json` is the machine-readable description. Set `PUBLIC_URL` to the address clients use (`https://api.example.com`); everything served points there.

The sources are in `src/adapters/http/docs/`:

- `schemas.ts`: what the API answers, as zod schemas. `openapi.ts` generates the OpenAPI document from them and holds the paths, parameters and example answers.
- `guide.md`: the introduction and the WebSocket guide.
- `sweatling-client.js`: the client library, served as it is.
- `examples/`: one HTML file per browser example (also opened in StackBlitz through `/examples/<name>/stackblitz`), and the Node scripts.

`test/docs.test.ts` keeps it true: it fails when a route is not in the document, when an example does not fit its schema, when a real answer has a field the schema lacks, when a link in the guide is dead, and it runs the guide's WebSocket client and the Node examples against a real server. `test/sweatling-client.test.ts` covers the client library.

## Authorize the bot account

The bot reads chat over EventSub and writes through the chat API, which needs a user token for the bot account with `user:read:chat`, `user:write:chat` and `user:bot`. Once per install (and again if the token is ever revoked):

```sh
docker compose run --rm app node src/scripts/twitch-authorize.ts          # prints the URL to open as the bot account
docker compose run --rm app node src/scripts/twitch-authorize.ts <code>   # stores the token in the database
docker compose restart app
```

Outside Docker: `pnpm twitch:authorize [code]`. From then on the token is refreshed and kept in the `twitch_tokens` table; `TWITCH_ACCESS_TOKEN` and `TWITCH_REFRESH_TOKEN` only seed an empty table.

## Import the old bot's data

Once, before the new bot goes live: brings the old bot's Sweatlings (the images on Cloudflare whose old-bot metadata has this Broadcaster as `channel`, test images left out; images with any other metadata layout are not the old bot's and are ignored) and its settings (Opt-outs, Meanings, this Broadcaster's Banned Gifters and Theme, the Bot Admins) into the database.

```sh
# the old bot's data directory (ignore.json, meanings.json, bannedGifters.json, themes.json) is mounted read-only
docker compose run --rm -v /path/to/old/data:/old-data:ro app \
  node src/scripts/import.ts /old-data --admins login1,login2 --dry-run
```

With the stack already running (also under `docker stack deploy`, where `compose run` is not available), copy the directory into the app container and run it there:

```sh
APP=$(docker ps -qf name=app | head -1)
docker cp /path/to/old/data "$APP":/tmp/old-data
docker exec "$APP" node src/scripts/import.ts /tmp/old-data --admins login1,login2 --dry-run
```

Outside Docker: `pnpm import:old-data /path/to/old/data --admins login1,login2 --dry-run`.

Against the real account it lists about 64,000 images and takes about two minutes, nearly all of it the Cloudflare listing.

- `--dry-run` prints the summary of what would be imported and writes no data. Read it, then run the same command without it.
- `--admins` is the old `TWITCH_ADMINS` list. A name that is no longer a Twitch account cannot be a Bot Admin and is listed in the summary.
- `--broadcaster <login>` is only needed if the channel was renamed: the old bot stored the Broadcaster's login, and by default the current login of `TWITCH_BROADCASTER_ID` is used.
- It needs `DATABASE_URL`, `TWITCH_BROADCASTER_ID`, `TWITCH_CLIENT_ID`, `TWITCH_CLIENT_SECRET`, `CLOUDFLARE_ACCOUNT_ID` and `CLOUDFLARE_API_TOKEN` (the token must be allowed to read Images), validated as the bot validates them. The bot account does not have to be authorized.
- The database is checked first, and pending migrations are applied, also on a dry run. Everything else is written in one transaction: a failed run leaves nothing behind.
- Names are resolved to Twitch accounts. An Opt-out, Banned Gifter or Meaning whose name is no longer an account is kept under the name, and such an Opt-out still blocks whoever uses that name.
- Running it again adds nothing. What is already in the database wins: an existing Theme or Meaning is not replaced, and an Opt-out someone removed in the new bot comes back if the import is run afterwards, so do not run it again once the bot is in use.
- Imported Sweatlings are always listed as older than the ones the new bot makes, in the order they were uploaded, whenever the import runs. Their `deliverySeq` is 0 or negative, and they are not sent over the WebSocket.

## Releases

The version lives in `package.json` and is shown by `/health`, the API reference and the `started` log line. It follows semver for clients of the API: major when they must change, minor for additions and for chat command changes, patch for the rest.

```sh
pnpm release minor            # or patch, major, or an exact x.y.z: sets the version, commits and tags vX.Y.Z
git push --follow-tags

# on the host, in the checkout
scripts/deploy.sh             # pulls, builds the release as twitch-sweat:X.Y.Z, starts it, checks /health
scripts/deploy.sh 2.1.0       # back to an earlier release, from its image
```

`deploy.sh` refuses a commit that is not a release. Going back does not undo database migrations.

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
