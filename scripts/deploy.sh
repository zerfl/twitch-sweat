#!/bin/sh
# Deploys the newest release on the host it is run on, from the checkout it is in:
#   scripts/deploy.sh             pull main, build it as twitch-sweat:<version>, start it, check health
#   scripts/deploy.sh <version>   go back (or forward) to an image built earlier, without rebuilding
set -eu
cd "$(dirname "$0")/.."

health() {
	port=$(sed -n 's/^HTTP_PORT=//p' .env)
	answer=$(curl -fsS -m 10 "http://127.0.0.1:${port:-3000}/health") || { echo "The bot is not healthy; see: docker compose logs app" >&2; exit 1; }
	echo "$answer"
}

# The stack always runs twitch-sweat:latest; each release is also kept as twitch-sweat:<version>.
start() {
	docker compose up -d --wait --no-build app
	health
}

if [ $# -eq 1 ]; then
	docker image inspect "twitch-sweat:$1" >/dev/null 2>&1 || { echo "There is no image twitch-sweat:$1 on this host." >&2; exit 1; }
	docker tag "twitch-sweat:$1" twitch-sweat:latest
	start
	exit 0
fi

git pull --ff-only
version=$(sed -n 's/^[[:space:]]*"version": "\(.*\)",$/\1/p' package.json)
# Only a release is deployed: the commit `pnpm release` tagged.
if [ "$(git tag --points-at HEAD --list "v$version")" != "v$version" ]; then
	echo "HEAD is not the release v$version. Make one with \`pnpm release\`, push it with --follow-tags, then run this again." >&2
	exit 1
fi

docker compose build app
docker tag twitch-sweat:latest "twitch-sweat:$version"
start
