// What the API answers, as zod schemas. The OpenAPI document is generated from them and
// test/docs.test.ts checks real answers against them, so an undocumented field fails a test.
import { z } from 'zod';

export const registry = z.registry<{ id: string; description?: string }>();

const named = <T extends z.ZodType>(id: string, description: string, schema: T): T => {
	registry.add(schema, { id, description });
	return schema;
};

const instant = z.iso.datetime().describe('ISO 8601, UTC.');
const count = z.int().min(0);

export const user = named(
	'User',
	'A Twitch account as the bot last saw it.',
	z.strictObject({
		id: z.string().describe('Twitch user ID. Stable across renames.'),
		login: z.string().describe('Current login, lowercase.'),
		displayName: z.string(),
	}),
);

export const sweatling = named(
	'Sweatling',
	'One generated avatar. The same object is served over HTTP and the WebSocket.',
	z.strictObject({
		id: z.int().describe('Generation ID. Use it with `GET /sweatlings/{id}`. Not in delivery order.'),
		deliverySeq: z
			.int()
			.describe(
				'Position in the order Sweatlings were finished. Lists are sorted by it and it is the WebSocket cursor. ' +
					'1 and up for Sweatlings made by this bot; 0 and below for those imported from the old bot.',
			),
		imageUrl: z.url().describe('The image, a PNG.'),
		subjectName: z.string().describe('The name the Sweatling was made for, as it was given.'),
		recipient: user
			.nullable()
			.describe('The Twitch account behind the name; `null` when the name is not a known account.'),
		triggerKind: z
			.string()
			.describe(
				'What caused it: `sub`, `resub`, `sub_gift`, `community_sub_gift`, `gift_paid_upgrade`, `prime_paid_upgrade`, ' +
					'`pay_it_forward` or `manual`. It says who the Sweatling is for: the person who received the gift for `sub_gift`, ' +
					'the Gifter for `community_sub_gift` and `pay_it_forward` ("Anonymous" for an anonymous community gift), ' +
					'the name asked for with `manual`, and otherwise the subscriber. ' +
					"An imported Sweatling whose event the old bot's log does not settle has one of the old kinds instead: `subscribing` (a sub of some kind) or `gifting` (the person gifted subs).",
			),
		theme: z.string().nullable().describe('The Theme in effect when it was made, if any.'),
		style: z
			.string()
			.nullable()
			.describe('Art style keyword, e.g. `pixel`, `ukiyoe`, `watercolor`. `null` for imported Sweatlings without one.'),
		completedAt: instant,
	}),
);

export const sweatlingPage = named(
	'SweatlingPage',
	'One page of Sweatlings, newest first.',
	z.strictObject({
		sweatlings: z.array(sweatling),
		nextCursor: z
			.int()
			.nullable()
			.describe('Pass as `before` to get the next older page. `null` on the last page. Can be 0 or negative.'),
	}),
);

export const health = named(
	'Health',
	'Whether the bot is up.',
	z.strictObject({
		status: z.enum(['ok', 'unavailable']),
		version: z.string().describe('The release that is running, e.g. `2.1.1`. Major changes when clients must change.'),
		app: z.literal('up'),
		database: z.enum(['up', 'down']),
	}),
);

export const error = named(
	'Error',
	'Every error answer.',
	z.strictObject({
		error: z.enum(['bad_request', 'not_found', 'method_not_allowed', 'internal_error']),
		message: z.string().optional().describe('What is wrong with the request. Only on `bad_request`.'),
	}),
);

const outcomeCounts = { succeeded: count, failed: count, pending: count };

const generationCounts = named(
	'GenerationCounts',
	'Generations by how they ended. Skipped ones are not counted.',
	z.strictObject({
		total: count,
		byOutcome: z.strictObject(outcomeCounts),
		byTriggerKind: z.array(z.strictObject({ triggerKind: z.string(), ...outcomeCounts })),
	}),
);

const timing = named(
	'Timing',
	'Milliseconds. `avg`, `p50` and `p95` are `null` when `count` is 0.',
	z.strictObject({
		count,
		avg: z.number().nullable(),
		p50: z.number().nullable(),
		p95: z.number().nullable(),
	}),
);

const period = z.strictObject({
	from: instant.nullable().describe('`null` when the request had no `from`.'),
	to: instant,
});
const connectionCounts = z.strictObject({ connected: count, disconnected: count });
const modelTokens = z.array(z.strictObject({ model: z.string(), inputTokens: count, outputTokens: count }));
const skippedTriggers = z
	.array(z.strictObject({ reason: z.string().describe('E.g. `opted_out`, `banned_gifter`.'), count }))
	.describe('Triggers that made no Sweatling, by reason.');
const styles = z.array(z.strictObject({ style: z.string(), count })).describe('Sweatlings per art style.');
const commands = z
	.array(z.strictObject({ command: z.string(), permitted: count, denied: count }))
	.describe('Chat command uses, by whether the caller was allowed.');

export const stats = named(
	'Stats',
	'Summary statistics for a period.',
	z.strictObject({
		period,
		uptime: z.strictObject({
			periodSeconds: z.number().describe('Length of the period; without `from` it starts at the first recorded start.'),
			upSeconds: z.number(),
			ratio: z.number().describe('`upSeconds / periodSeconds`.'),
			processStarts: count,
			connections: z.strictObject({ twitch: connectionCounts, discord: connectionCounts }),
		}),
		generations: generationCounts,
		skippedTriggers,
		attempts: z.strictObject({
			total: count,
			retries: count.describe('Attempts after the first of their Generation.'),
			failed: count,
			retryRate: z.number().describe('Share of the Generations that ran which needed more than one Attempt.'),
			failuresByStage: z.strictObject({ text: count, image: count, upload: count }),
		}),
		speed: z
			.strictObject({ textMs: timing, imageMs: timing, uploadMs: timing, generationMs: timing })
			.describe(
				'Each stage over every Attempt that reached it; `generationMs` from Trigger to success or final failure.',
			),
		tokens: z.strictObject({ text: modelTokens, image: modelTokens }),
		styles,
		topRecipients: z.array(z.strictObject({ user, sweatlings: count })).describe('By Sweatlings received.'),
		topGifters: z
			.array(z.strictObject({ user, gifts: count }))
			.describe('By subs gifted, whether or not each recipient got a Sweatling.'),
		anonymousGifts: count.describe('Subs gifted by Gifters Twitch does not name.'),
		announcements: z.array(z.strictObject({ destination: z.string(), sent: count, muted: count, failed: count })),
		commands,
	}),
);

export const userStats = named(
	'UserStats',
	"One person's statistics for a period.",
	z.strictObject({
		period,
		user,
		received: generationCounts.describe('Generations made for this person.'),
		firstSweatlingAt: instant.nullable(),
		lastSweatlingAt: instant.nullable(),
		styles,
		giftsGiven: count.describe('Subs they gifted.'),
		skippedTriggers,
		commands: commands.describe('Chat commands they typed.'),
	}),
);

const sweatlingMessage = z.strictObject({
	type: z.literal('sweatling'),
	seq: z.int().describe("The Sweatling's `deliverySeq`: remember the highest one and reconnect with `?after=<seq>`."),
	sweatling,
});
const tooFarBehindMessage = z.strictObject({
	type: z.literal('too_far_behind'),
	replayLimit: z.int().describe('The most Sweatlings a connection replays.'),
});
const liveMessage = z.strictObject({
	type: z.literal('live'),
	seq: z.int().describe('The newest sequence that exists. Everything after it arrives on this connection.'),
});

export const feedMessage = named(
	'FeedMessage',
	'A WebSocket message: one JSON text frame.',
	z.discriminatedUnion('type', [sweatlingMessage, tooFarBehindMessage, liveMessage]),
);
