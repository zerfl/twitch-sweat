Every Sweatling the bot makes for a Twitch sub, as JSON over HTTP and live over a WebSocket.

- **Base URL:** `{{API_URL}}`
- **No key, no sign-up.** Everything is public and read-only.
- **Works from a browser.** Every answer carries `Access-Control-Allow-Origin: *`.
- **JSON only.** Requests are `GET`; errors are `{ "error": "...", "message": "..." }`.

## Quick start

The five newest Sweatlings:

```sh
curl "{{API_URL}}/sweatlings?limit=5"
```

The same in JavaScript, in a browser or Node:

```js
const response = await fetch('{{API_URL}}/sweatlings?limit=5');
const { sweatlings, nextCursor } = await response.json();
for (const s of sweatlings) console.log(s.subjectName, s.imageUrl);
```

Or with the [client library](#description/client-library), which also handles paging and the WebSocket:

```js
import { createSweatlingClient } from '{{API_URL}}/sweatling-client.js';

const api = createSweatlingClient();
const { sweatlings } = await api.recent({ limit: 5 });
api.follow({ onSweatling: (s) => console.log('new:', s.subjectName, s.imageUrl) });
```

## Examples

Each one is a single HTML file with no build step. **Live** runs it right here against the real API; **Edit** opens it in StackBlitz, where you can change the code and see the result at once (it takes about fifteen seconds to start).

- **Live wall**: the WebSocket: new Sweatlings appear as they are made, and it survives disconnects. [Live]({{API_URL}}/examples/live-wall) · [Edit in StackBlitz]({{API_URL}}/examples/live-wall/stackblitz)
- **Gallery**: paging: browse every Sweatling ever made with "load more". [Live]({{API_URL}}/examples/gallery) · [Edit in StackBlitz]({{API_URL}}/examples/gallery/stackblitz)
- **Person lookup**: a person's Sweatlings and statistics by Twitch login. [Live]({{API_URL}}/examples/user) · [Edit in StackBlitz]({{API_URL}}/examples/user/stackblitz)
- **Stats dashboard**: the statistics endpoint drawn as tiles and bars. [Live]({{API_URL}}/examples/stats) · [Edit in StackBlitz]({{API_URL}}/examples/stats/stackblitz)

Two for Node 22 or newer, with nothing to install:

```sh
# Print every new Sweatling as it is made; survives restarts of your script.
curl -O {{API_URL}}/sweatling-client.js -O {{API_URL}}/examples/follow.mjs
node follow.mjs

# Download a person's Sweatling images into a folder.
curl -O {{API_URL}}/sweatling-client.js -O {{API_URL}}/examples/download.mjs
node download.mjs cheese_wizard ./sweatlings
```

## Paging

Lists are newest first and come in pages of `limit` (1 to 100, default 50). Each page has a `nextCursor`: pass it as `before` to get the next older page. `nextCursor` is `null` on the last page.

```js
let before = null;
do {
	const url = new URL('{{API_URL}}/sweatlings');
	url.searchParams.set('limit', '100');
	if (before !== null) url.searchParams.set('before', before);
	const page = await (await fetch(url)).json();
	for (const s of page.sweatlings) console.log(s.deliverySeq, s.subjectName);
	before = page.nextCursor;
} while (before !== null);
```

Two things that surprise people:

- **Cursors can be 0 or negative.** Sweatlings imported from the old bot are numbered 0 and below, oldest lowest. Treat the cursor as an opaque number and only stop on `null`.
- **Lists are ordered by `deliverySeq`, not `id`.** `deliverySeq` is the order Sweatlings were finished; `id` is not in that order.

## WebSocket

`{{WS_URL}}/ws` pushes every new Sweatling the moment it is finished. Every message is one JSON text frame; the server ignores anything you send.

```js
const socket = new WebSocket('{{WS_URL}}/ws');
socket.onmessage = (event) => {
	const message = JSON.parse(event.data);
	if (message.type === 'sweatling') console.log(message.seq, message.sweatling.imageUrl);
};
```

### Messages

There are three:

```json
{{FEED_EXAMPLES}}
```

| `type`           | Meaning                                                                                                        |
| ---------------- | -------------------------------------------------------------------------------------------------------------- |
| `sweatling`      | One finished Sweatling. `sweatling` is the same object the HTTP API serves; `seq` is its `deliverySeq`.        |
| `live`           | Catching up is over. `seq` is the newest sequence that exists; everything after it arrives on this connection. |
| `too_far_behind` | You asked to resume from too long ago; see below.                                                              |

`seq` only grows, in the order Sweatlings are finished. None is skipped and none is sent twice.

### Resuming after a disconnect

Connections drop: networks change, laptops sleep, the bot is redeployed. To miss nothing, remember the highest `seq` you received and reconnect with it:

```
{{WS_URL}}/ws?after=41
```

The server first sends every Sweatling newer than 41, in order, then `live`, then new ones as they are made. This also covers a restart of the bot, because the replay is read from the database.

- **Without `after`** nothing is replayed: `live` comes first and tells you the newest `seq`.
- **`after` must be a whole number, 0 or more.** Anything else is refused with HTTP 400 before the connection opens. `after=0` means everything this bot has made; imported Sweatlings (0 and below) are never sent over the WebSocket.
- **`too_far_behind`:** if more than `replayLimit` (100) Sweatlings are newer than `after`, none are replayed. You get `too_far_behind`, then `live` with the newest `seq`. Fetch the ones between your cursor and that `seq` from `GET /sweatlings`, then carry on with the connection.
- **A `live.seq` lower than your cursor** means the server has less than you thought (its database was reset). Continue from `live.seq`.

### A complete client

All of the above in about forty lines, with no library:

```js
const API = '{{API_URL}}';
let cursor = null; // load your saved cursor here to resume across restarts

function connect() {
	const query = cursor === null ? '' : `?after=${Math.max(cursor, 0)}`;
	const socket = new WebSocket(API.replace(/^http/, 'ws') + '/ws' + query);
	let tooFarBehind = false;
	let work = Promise.resolve();

	socket.onmessage = (event) => {
		const message = JSON.parse(event.data);
		// One message at a time, so a slow catch-up never lets a newer Sweatling overtake.
		work = work.then(async () => {
			if (message.type === 'sweatling') deliver(message.sweatling);
			if (message.type === 'too_far_behind') tooFarBehind = true;
			if (message.type === 'live') {
				if (tooFarBehind) await catchUp(message.seq);
				if (cursor === null || message.seq < cursor) cursor = message.seq;
			}
		});
	};
	socket.onclose = () => setTimeout(connect, 2000);
}

// Fetches what the WebSocket would not replay, oldest first.
async function catchUp(newest) {
	const missed = [];
	for (let before = newest + 1; before !== null;) {
		const page = await (await fetch(`${API}/sweatlings?limit=100&before=${before}`)).json();
		const wanted = page.sweatlings.filter((s) => s.deliverySeq > cursor);
		missed.push(...wanted);
		before = wanted.length < page.sweatlings.length ? null : page.nextCursor;
	}
	missed.reverse().forEach(deliver);
}

function deliver(sweatling) {
	if (cursor !== null && sweatling.deliverySeq <= cursor) return;
	cursor = sweatling.deliverySeq; // save it if you want to resume across restarts
	console.log(sweatling.subjectName, sweatling.imageUrl);
}

connect();
```

### Keeping the connection alive

The server pings every 30 seconds and drops a client that has not answered by the next ping. Browsers, Node and most libraries answer pings by themselves, so there is nothing to do. Frames you send that are larger than 1 KiB close the connection.

## Client library

`{{API_URL}}/sweatling-client.js` is the code above, tested, as one ES module with no dependencies. It runs in browsers and in Node 22 or newer.

```js
import { createSweatlingClient } from '{{API_URL}}/sweatling-client.js';
const api = createSweatlingClient();
```

| Call                                           | Gives you                                                                         |
| ---------------------------------------------- | --------------------------------------------------------------------------------- |
| `api.recent({ limit, before })`                | A page of recent Sweatlings: `{ sweatlings, nextCursor }`                         |
| `api.byId(id)`                                 | One Sweatling, or `null`                                                          |
| `api.forUser(idOrLogin, { limit, before })`    | A page of a person's Sweatlings                                                   |
| `api.all()` / `api.allForUser(idOrLogin)`      | Every Sweatling, newest first: `for await (const s of api.all())`                 |
| `api.stats({ from, to, top })`                 | Summary statistics                                                                |
| `api.userStats(idOrLogin, { from, to })`       | A person's statistics, or `null`                                                  |
| `api.follow({ onSweatling, after, onStatus })` | Live Sweatlings, each exactly once, in order; reconnects and catches up by itself |

`follow` returns `{ stop(), cursor }`. Save `cursor` and pass it back as `after` to resume where you left off, even days later. `onStatus` is told `connecting`, `catching_up`, `live`, `reconnecting` or `stopped`, which is handy for a status light.

Other errors than "not found" are thrown as `SweatlingApiError` with `status` and `body`.

In Node, download the file next to your script (`curl -O {{API_URL}}/sweatling-client.js`) and import it as `./sweatling-client.js`.

## Errors

| Status | `error`              | When                                                    |
| ------ | -------------------- | ------------------------------------------------------- |
| 400    | `bad_request`        | A parameter is malformed. `message` says which and why. |
| 404    | `not_found`          | No such path, Sweatling or person.                      |
| 405    | `method_not_allowed` | Anything but `GET`, `HEAD` or `OPTIONS`.                |
| 500    | `internal_error`     | Something broke on our side.                            |
| 503    |                      | `GET /health` only: the database is down.               |

There is no rate limit today. Please page with `limit=100` rather than many small requests, and use the WebSocket instead of polling.

The machine-readable description of everything below is at [`/openapi.json`]({{API_URL}}/openapi.json).
