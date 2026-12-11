// The OpenAPI document served at /openapi.json. test/docs.test.ts fails when a route is missing here,
// when an example below is not what its schema says, or when a real answer does not fit its schema.
import { z } from 'zod';
import { VERSION } from '../../../version.ts';
import { registry } from './schemas.ts';

const ref = (name: string) => ({ $ref: `#/components/schemas/${name}` });

/** zod's output without what only clutters a rendered reference. */
function tidy(value: unknown): unknown {
	if (Array.isArray(value)) return value.map(tidy);
	if (value === null || typeof value !== 'object') return value;
	const out: Record<string, unknown> = {};
	for (const [key, child] of Object.entries(value)) {
		if (key === '$schema' || key === '$id') continue;
		if ((key === 'minimum' || key === 'maximum') && Math.abs(child as number) === Number.MAX_SAFE_INTEGER) continue;
		if (key === 'pattern' && 'format' in value) continue;
		out[key] = tidy(child);
	}
	return out;
}

const sweatlingExample = {
	id: 58980,
	deliverySeq: 1,
	imageUrl: 'https://i.curvyspiderwife.com/Rv89j7wNkM4.png',
	subjectName: 'myndzi',
	recipient: { id: '25022069', login: 'myndzi', displayName: 'myndzi' },
	triggerKind: 'resub',
	theme: null,
	style: 'ukiyoe',
	completedAt: '2026-12-11T17:15:47.396Z',
};

const importedExample = {
	id: 58979,
	deliverySeq: 0,
	imageUrl: 'https://i.curvyspiderwife.com/2CdRxhd4uj.png',
	subjectName: 'leodurlevant',
	recipient: { id: '129436796', login: 'leodurlevant', displayName: 'Leodurlevant' },
	triggerKind: 'subscribing',
	theme: null,
	style: 'flat',
	completedAt: '2026-12-10T17:56:32.377Z',
};

const generationCountsExample = {
	total: 120,
	byOutcome: { succeeded: 115, failed: 4, pending: 1 },
	byTriggerKind: [
		{ triggerKind: 'sub_gift', succeeded: 60, failed: 2, pending: 0 },
		{ triggerKind: 'resub', succeeded: 55, failed: 2, pending: 1 },
	],
};

/** One example answer per schema; each is checked against its schema by the tests. */
export const examples = {
	Sweatling: sweatlingExample,
	SweatlingPage: { sweatlings: [sweatlingExample, importedExample], nextCursor: 0 },
	Health: { status: 'ok', version: VERSION, app: 'up', database: 'up' },
	Error: { error: 'bad_request', message: 'limit must be a number from 1 to 100' },
	Stats: {
		period: { from: '2027-01-01T00:00:00.000Z', to: '2027-02-01T00:00:00.000Z' },
		uptime: {
			periodSeconds: 2678400,
			upSeconds: 2671200,
			ratio: 0.9973,
			processStarts: 3,
			connections: { twitch: { connected: 4, disconnected: 1 }, discord: { connected: 3, disconnected: 0 } },
		},
		generations: generationCountsExample,
		skippedTriggers: [{ reason: 'opted_out', count: 7 }],
		attempts: {
			total: 131,
			retries: 11,
			failed: 15,
			retryRate: 0.0756,
			failuresByStage: { text: 1, image: 13, upload: 1 },
		},
		speed: {
			textMs: { count: 131, avg: 2100.5, p50: 1900, p95: 4200 },
			imageMs: { count: 130, avg: 21000, p50: 19500, p95: 41000 },
			uploadMs: { count: 116, avg: 800, p50: 700, p95: 1500 },
			generationMs: { count: 119, avg: 26000, p50: 23000, p95: 60000 },
		},
		tokens: {
			text: [{ model: 'gpt-5.4', inputTokens: 117900, outputTokens: 19650 }],
			image: [{ model: 'gpt-image-2', inputTokens: 20800, outputTokens: 137280 }],
		},
		styles: [
			{ style: 'pixel', count: 9 },
			{ style: 'ukiyoe', count: 7 },
		],
		topRecipients: [{ user: { id: '25022069', login: 'myndzi', displayName: 'myndzi' }, sweatlings: 5 }],
		topGifters: [{ user: { id: '3001', login: 'generous', displayName: 'Generous' }, gifts: 40 }],
		anonymousGifts: 12,
		announcements: [
			{ destination: 'twitch', sent: 100, muted: 12, failed: 1 },
			{ destination: 'discord', sent: 113, muted: 0, failed: 0 },
			{ destination: 'websocket', sent: 115, muted: 0, failed: 0 },
		],
		commands: [{ command: 'aisweatling', permitted: 14, denied: 3 }],
	},
	UserStats: {
		period: { from: null, to: '2027-02-01T00:00:00.000Z' },
		user: { id: '25022069', login: 'myndzi', displayName: 'myndzi' },
		received: {
			total: 6,
			byOutcome: { succeeded: 5, failed: 1, pending: 0 },
			byTriggerKind: [{ triggerKind: 'resub', succeeded: 5, failed: 1, pending: 0 }],
		},
		firstSweatlingAt: '2027-01-03T18:22:10.000Z',
		lastSweatlingAt: '2027-01-29T20:01:44.000Z',
		styles: [{ style: 'pixel', count: 2 }],
		giftsGiven: 3,
		skippedTriggers: [{ reason: 'opted_out', count: 1 }],
		commands: [{ command: 'myai', permitted: 4, denied: 0 }],
	},
} as const;

/** Example WebSocket messages, in the order a resuming client sees them. Checked against `FeedMessage`. */
export const feedExamples = [
	{ type: 'sweatling', seq: 1, sweatling: sweatlingExample },
	{ type: 'too_far_behind', replayLimit: 100 },
	{ type: 'live', seq: 1 },
] as const;

const json = (schema: keyof typeof examples) => ({
	'application/json': { schema: ref(schema), example: examples[schema] },
});

const errorReply = (description: string, example: { error: string; message?: string }) => ({
	description,
	content: { 'application/json': { schema: ref('Error'), example } },
});

const badRequest = (message: string) =>
	errorReply('A parameter is malformed; `message` says which.', { error: 'bad_request', message });

const limit = {
	name: 'limit',
	in: 'query',
	description: 'Page size.',
	schema: { type: 'integer', minimum: 1, maximum: 100, default: 50 },
};
const before = {
	name: 'before',
	in: 'query',
	description: 'The `nextCursor` of the page before: only older Sweatlings are returned. Can be 0 or negative.',
	schema: { type: 'integer' },
};
const idOrLogin = {
	name: 'idOrLogin',
	in: 'path',
	required: true,
	description: 'A Twitch user ID, or a current login in any case.',
	schema: { type: 'string' },
	example: 'myndzi',
};
const instant = (name: string, description: string) => ({
	name,
	in: 'query',
	description: `${description} An ISO 8601 date (\`2027-01-31\`) or date-time (\`2027-01-31T12:00:00Z\`).`,
	schema: { type: 'string' },
});
const from = instant('from', 'Start of the period, inclusive. Without it the period has no start.');
const to = instant('to', 'End of the period, exclusive. Without it the period ends now.');

/** The whole document. `publicUrl` is where clients reach the API; `guide` becomes the introduction. */
export function openApiDocument(publicUrl: string, guide: string) {
	const { schemas } = z.toJSONSchema(registry, { uri: (id) => `#/components/schemas/${id}` });
	return {
		openapi: '3.1.0',
		info: {
			title: 'Sweatling API',
			version: VERSION,
			description: guide,
		},
		servers: [{ url: publicUrl }],
		tags: [
			{ name: 'Sweatlings', description: 'The generated avatars. Only finished ones are served.' },
			{ name: 'Statistics', description: 'Figures computed from what the bot recorded, on every request.' },
			{ name: 'Service' },
		],
		paths: {
			'/sweatlings': {
				get: {
					operationId: 'listSweatlings',
					tags: ['Sweatlings'],
					summary: 'List recent Sweatlings',
					description:
						'Newest first, by `deliverySeq`. To read further back, pass the `nextCursor` of one page as `before` of the next, until `nextCursor` is `null`.',
					parameters: [limit, before],
					responses: {
						200: { description: 'A page of Sweatlings.', content: json('SweatlingPage') },
						400: badRequest('limit must be a number from 1 to 100'),
					},
				},
			},
			'/sweatlings/{id}': {
				get: {
					operationId: 'getSweatling',
					tags: ['Sweatlings'],
					summary: 'Get one Sweatling',
					parameters: [
						{
							name: 'id',
							in: 'path',
							required: true,
							description: "The Sweatling's `id` (not its `deliverySeq`).",
							schema: { type: 'integer', minimum: 0 },
							example: 58980,
						},
					],
					responses: {
						200: { description: 'The Sweatling.', content: json('Sweatling') },
						400: badRequest('id must be a number'),
						404: errorReply('No finished Sweatling has that ID.', { error: 'not_found' }),
					},
				},
			},
			'/users/{idOrLogin}/sweatlings': {
				get: {
					operationId: 'listUserSweatlings',
					tags: ['Sweatlings'],
					summary: "List a person's Sweatlings",
					description:
						'Newest first, paged like `GET /sweatlings`. Sweatlings made for a name that was never a Twitch account are found under that name. Someone unknown gets an empty list, not a 404.',
					parameters: [idOrLogin, limit, before],
					responses: {
						200: { description: 'A page of their Sweatlings.', content: json('SweatlingPage') },
						400: badRequest('before must be the nextCursor of an earlier page'),
					},
				},
			},
			'/stats': {
				get: {
					operationId: 'getStats',
					tags: ['Statistics'],
					summary: 'Get summary statistics',
					description:
						'Generations, and the Attempts, speed, tokens and styles belonging to them, are counted in the period the Generation was created in. Skipped Triggers, Announcements and commands are counted by their own time.',
					parameters: [
						from,
						to,
						{
							name: 'top',
							in: 'query',
							description: 'Length of `topRecipients` and `topGifters`.',
							schema: { type: 'integer', minimum: 1, maximum: 100, default: 10 },
						},
					],
					responses: {
						200: { description: 'The statistics.', content: json('Stats') },
						400: badRequest('from must be an ISO 8601 date or date-time'),
					},
				},
			},
			'/users/{idOrLogin}/stats': {
				get: {
					operationId: 'getUserStats',
					tags: ['Statistics'],
					summary: "Get a person's statistics",
					parameters: [idOrLogin, from, to],
					responses: {
						200: { description: 'Their statistics.', content: json('UserStats') },
						400: badRequest('from must not be after to'),
						404: errorReply('The bot has never seen this person. A name that never was a Twitch account is also 404.', {
							error: 'not_found',
						}),
					},
				},
			},
			'/health': {
				get: {
					operationId: 'getHealth',
					tags: ['Service'],
					summary: 'Check the bot is up',
					responses: {
						200: { description: 'Up.', content: json('Health') },
						503: {
							description: 'The database is down.',
							content: {
								'application/json': {
									schema: ref('Health'),
									example: { status: 'unavailable', version: VERSION, app: 'up', database: 'down' },
								},
							},
						},
					},
				},
			},
		},
		components: { schemas: tidy(schemas) },
	};
}
