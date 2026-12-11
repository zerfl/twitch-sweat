// Sweatling API client. One file, no dependencies; runs in browsers and in Node 22+.
//
//   import { createSweatlingClient } from '{{API_URL}}/sweatling-client.js';
//   const api = createSweatlingClient();
//   const { sweatlings } = await api.recent({ limit: 10 });
//   api.follow({ onSweatling: (s) => console.log(s.subjectName, s.imageUrl) });

const DEFAULT_URL = '{{API_URL}}';

/**
 * @typedef {{ id: string, login: string, displayName: string }} User
 * @typedef {{ id: number, deliverySeq: number, imageUrl: string, subjectName: string, recipient: User | null,
 *   triggerKind: string, theme: string | null, style: string | null, completedAt: string }} Sweatling
 * @typedef {{ sweatlings: Sweatling[], nextCursor: number | null }} SweatlingPage
 * @typedef {{ limit?: number, before?: number | null }} PageOptions
 * @typedef {{ from?: string | Date, to?: string | Date }} PeriodOptions
 * @typedef {'connecting' | 'catching_up' | 'live' | 'reconnecting' | 'stopped'} FollowStatus
 */

/** An answer other than 2xx. `status` is the HTTP status, `body` the parsed `{ error, message? }`. */
export class SweatlingApiError extends Error {
	/** @param {number} status @param {{ error?: string, message?: string }} body */
	constructor(status, body) {
		super(body.message ?? body.error ?? `HTTP ${status}`);
		this.name = 'SweatlingApiError';
		this.status = status;
		this.body = body;
	}
}

/**
 * @param {string} [baseUrl] Where the API lives.
 * @param {{ fetch?: typeof fetch, WebSocket?: typeof WebSocket }} [platform] Only for runtimes without the globals.
 */
export function createSweatlingClient(baseUrl = DEFAULT_URL, platform = {}) {
	const base = baseUrl.replace(/\/+$/, '');
	const doFetch = platform.fetch ?? fetch;
	const Socket = platform.WebSocket ?? WebSocket;

	/** @param {string} path @param {Record<string, unknown>} [query] @returns {Promise<any>} */
	async function get(path, query = {}) {
		const url = new URL(base + path);
		for (const [key, value] of Object.entries(query)) {
			if (value === undefined || value === null) continue;
			url.searchParams.set(key, value instanceof Date ? value.toISOString() : String(value));
		}
		const response = await doFetch(url);
		/** @type {any} */
		const body = await response.json().catch(() => ({}));
		if (!response.ok) throw new SweatlingApiError(response.status, body);
		return body;
	}

	const person = (/** @type {string} */ idOrLogin) => `/users/${encodeURIComponent(idOrLogin)}`;

	/** Every page of a list, newest first, until `nextCursor` is null. */
	async function* pages(/** @type {(page: PageOptions) => Promise<SweatlingPage>} */ fetchPage, limit = 100) {
		/** @type {number | null} */
		let before = null;
		do {
			const page = await fetchPage({ limit, before });
			yield page.sweatlings;
			before = page.nextCursor;
		} while (before !== null);
	}

	const client = {
		/** Recent Sweatlings, newest first. @param {PageOptions} [page] @returns {Promise<SweatlingPage>} */
		recent: (page = {}) => get('/sweatlings', page),

		/** One Sweatling, or null when there is none with that ID. @returns {Promise<Sweatling | null>} */
		async byId(/** @type {number} */ id) {
			try {
				return await get(`/sweatlings/${id}`);
			} catch (error) {
				if (error instanceof SweatlingApiError && error.status === 404) return null;
				throw error;
			}
		},

		/** A person's Sweatlings by Twitch user ID or login, newest first. @returns {Promise<SweatlingPage>} */
		forUser: (/** @type {string} */ idOrLogin, /** @type {PageOptions} */ page = {}) =>
			get(`${person(idOrLogin)}/sweatlings`, page),

		/** Summary statistics. @param {PeriodOptions & { top?: number }} [options] */
		stats: (options = {}) => get('/stats', options),

		/** One person's statistics, or null for someone the bot has never seen. @param {PeriodOptions} [period] */
		async userStats(/** @type {string} */ idOrLogin, period = {}) {
			try {
				return await get(`${person(idOrLogin)}/stats`, period);
			} catch (error) {
				if (error instanceof SweatlingApiError && error.status === 404) return null;
				throw error;
			}
		},

		/** Walks all Sweatlings, newest first: `for await (const sweatling of api.all())`. */
		async *all() {
			for await (const page of pages(client.recent)) yield* page;
		},

		/** Walks all of a person's Sweatlings, newest first. */
		async *allForUser(/** @type {string} */ idOrLogin) {
			for await (const page of pages((options) => client.forUser(idOrLogin, options))) yield* page;
		},

		/**
		 * Calls `onSweatling` for every new Sweatling, in order, each exactly once, for as long as the page or
		 * process lives. Reconnects by itself and fetches whatever was made while it was away.
		 *
		 * @param {object} options
		 * @param {(sweatling: Sweatling) => void} options.onSweatling
		 * @param {number | null} [options.after] The `deliverySeq` of the last Sweatling you already have: everything
		 *   newer is delivered first. Leave out to start with whatever is made from now on.
		 * @param {(status: FollowStatus) => void} [options.onStatus]
		 * @param {number} [options.retryDelayMs] First wait before reconnecting; doubles up to 30 s.
		 * @returns {{ stop(): void, readonly cursor: number | null }} `cursor` is the last `deliverySeq` delivered.
		 */
		follow({ onSweatling, after = null, onStatus = () => {}, retryDelayMs = 1000 }) {
			let cursor = after;
			let stopped = false;
			let delay = retryDelayMs;
			/** @type {WebSocket | undefined} */
			let socket;
			/** @type {ReturnType<typeof setTimeout> | undefined} */
			let timer;

			const deliver = (/** @type {Sweatling} */ sweatling) => {
				if (cursor !== null && sweatling.deliverySeq <= cursor) return;
				cursor = sweatling.deliverySeq;
				onSweatling(sweatling);
			};

			/** Everything after the cursor up to `newest`, over HTTP, oldest first. */
			async function backfill(/** @type {number} */ newest) {
				/** @type {Sweatling[]} */
				const missed = [];
				/** @type {number | null} */
				let before = newest + 1;
				while (before !== null) {
					/** @type {SweatlingPage} */
					const page = await client.recent({ limit: 100, before });
					const wanted = page.sweatlings.filter((s) => s.deliverySeq > (cursor ?? 0));
					missed.push(...wanted);
					before = wanted.length < page.sweatlings.length ? null : page.nextCursor;
				}
				for (const sweatling of missed.reverse()) deliver(sweatling);
			}

			function connect() {
				if (stopped) return;
				onStatus('connecting');
				// The server only takes cursors of 0 and up; imported Sweatlings sit at 0 and below.
				const query = cursor === null ? '' : `?after=${Math.max(cursor, 0)}`;
				const ws = new Socket(base.replace(/^http/, 'ws') + '/ws' + query);
				socket = ws;
				let tooFarBehind = false;
				// Messages are handled one at a time, so a slow backfill never lets a newer Sweatling overtake.
				/** @type {Promise<unknown>} */
				let queue = Promise.resolve();

				const handle = async (/** @type {any} */ message) => {
					if (message.type === 'sweatling') deliver(message.sweatling);
					else if (message.type === 'too_far_behind') tooFarBehind = true;
					else if (message.type === 'live') {
						if (tooFarBehind) {
							onStatus('catching_up');
							await backfill(message.seq);
						}
						// A server with less than we have seen was reset: continue from what it has.
						if (cursor === null || message.seq < cursor) cursor = message.seq;
						delay = retryDelayMs;
						onStatus('live');
					}
				};

				// After a failed backfill nothing more from this connection may be delivered, or the gap would be skipped.
				let broken = false;
				ws.addEventListener('message', (event) => {
					queue = queue
						.then(() => (broken ? undefined : handle(JSON.parse(event.data))))
						.catch(() => {
							broken = true;
							ws.close();
						});
				});
				ws.addEventListener('close', () => {
					if (stopped || socket !== ws) return;
					onStatus('reconnecting');
					timer = setTimeout(connect, delay);
					delay = Math.min(delay * 2, 30_000);
				});
				// A failed connection also fires `close`, which is where reconnecting happens.
				ws.addEventListener('error', () => {});
			}

			connect();
			return {
				stop() {
					stopped = true;
					clearTimeout(timer);
					socket?.close();
					onStatus('stopped');
				},
				get cursor() {
					return cursor;
				},
			};
		},
	};
	return client;
}
