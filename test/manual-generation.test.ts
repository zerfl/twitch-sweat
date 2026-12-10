import { expect, test } from 'vitest';
import { bootApp } from './harness/boot.ts';
import { BROADCASTER } from './harness/twitch.ts';

const viewer = { id: '2001', login: 'cheese_wizard', displayName: 'Cheese_Wizard' };

test('!aisweatling for a real account makes a Sweatling for that Recipient and links it in chat', async () => {
	const app = await bootApp();
	app.fakes.twitchUsers.add(viewer);
	app.fakes.textModel.replyWith('A watercolor painting of a cute BLUE round-faced avatar with blue skin');

	await app.twitch.say(BROADCASTER, '!aisweatling @cheese_wizard');
	await app.idle();

	const [upload] = app.fakes.imageHost.uploads;
	expect(app.fakes.imageModel.prompts).toEqual([
		'A watercolor painting of a cute BLUE round-faced avatar with blue skin',
	]);
	expect(app.fakes.twitchChat.sent).toEqual([
		`@TheBroadcaster requested generation for @cheese_wizard. Here's the sweatling: https://images.test/${upload!.imageId}.png`,
	]);

	const generation = await app.db.selectFrom('generations').selectAll().executeTakeFirstOrThrow();
	expect(generation).toMatchObject({
		trigger_kind: 'manual',
		source: 'twitch',
		subject_name: 'cheese_wizard',
		recipient_user_id: '2001',
		requester_user_id: BROADCASTER.id,
		status: 'succeeded',
		image_id: upload!.imageId,
		delivery_seq: 1,
	});
	expect(upload!.metadata).toEqual({ generationId: generation.id });
	expect(upload!.data).toEqual(app.fakes.imageModel.image);

	const recipient = await app.db
		.selectFrom('users')
		.selectAll()
		.where('twitch_user_id', '=', '2001')
		.executeTakeFirstOrThrow();
	expect(recipient).toMatchObject({ login: 'cheese_wizard', display_name: 'Cheese_Wizard' });
});

test('a made-up name gets a name-only Generation', async () => {
	const app = await bootApp();

	await app.twitch.say(BROADCASTER, '!aisweatling Großmeister');
	await app.idle();

	const generation = await app.db.selectFrom('generations').selectAll().executeTakeFirstOrThrow();
	expect(generation).toMatchObject({ subject_name: 'Großmeister', recipient_user_id: null, status: 'succeeded' });
	expect(app.fakes.textModel.requests[0]!.input).toContain('Großmeister');
	expect(app.fakes.twitchChat.sent).toEqual([
		`@TheBroadcaster requested generation for @Großmeister. Here's the sweatling: https://images.test/${generation.image_id}.png`,
	]);
});

test('a named Style is used and told to the text model', async () => {
	const app = await bootApp();

	await app.twitch.say(BROADCASTER, '!aisweatling Bob PIXEL');
	await app.idle();

	const generation = await app.db.selectFrom('generations').selectAll().executeTakeFirstOrThrow();
	expect(generation.style).toBe('pixel');
	const { instructions } = app.fakes.textModel.requests[0]!;
	expect(instructions).toContain('pixel art');
	expect(instructions).toContain('evoking a retro, 16-bit pixel art style');
});

test('an unknown Style falls back to one from the catalogue', async () => {
	const app = await bootApp();

	await app.twitch.say(BROADCASTER, '!aisweatling Bob nosuchstyle');
	await app.idle();

	const generation = await app.db.selectFrom('generations').selectAll().executeTakeFirstOrThrow();
	expect(generation.status).toBe('succeeded');
	expect(KNOWN_KEYWORDS).toContain(generation.style);
});

// A sample of the catalogue carried over from the old bot, written out so the test does not read the code's own list.
const KNOWN_KEYWORDS = [
	'oil',
	'watercolor',
	'pixel',
	'glitch',
	'neon',
	'byzantine',
	'expressionism',
	'charcoal',
	'pastel_illustration',
	'anime80s',
	'anime90s',
	'fauvism',
	'flat',
	'sketch',
	'popart',
	'vinyl',
	'romanticism',
	'art_nouveau',
	'fresco',
	'art_deco',
	'ukiyoe',
	'vaporwave',
	'risograph',
	'gouache',
	'tvad90s',
	'acrylic',
];

test('the Attempt records the prompt, models, time per stage and token usage', async () => {
	const app = await bootApp();
	app.fakes.textModel.replyWith('the final prompt');
	app.fakes.textModel.takes(1200);
	app.fakes.imageModel.takes(8000);
	app.fakes.imageHost.takes(300);
	const startedAt = app.fakes.clock.now();

	await app.twitch.say(BROADCASTER, '!aisweatling Bob');
	await app.idle();

	const generation = await app.db.selectFrom('generations').selectAll().executeTakeFirstOrThrow();
	expect(generation.created_at).toEqual(startedAt);
	expect(generation.completed_at).toEqual(new Date(startedAt.getTime() + 9500));

	const attempts = await app.db.selectFrom('attempts').selectAll().execute();
	expect(attempts).toHaveLength(1);
	expect(attempts[0]).toMatchObject({
		generation_id: generation.id,
		number: 1,
		prompt: 'the final prompt',
		text_model: 'fake-text-model',
		image_model: 'fake-image-model',
		text_ms: 1200,
		image_ms: 8000,
		upload_ms: 300,
		text_input_tokens: 900,
		text_output_tokens: 150,
		image_input_tokens: 160,
		image_output_tokens: 1056,
		outcome: 'succeeded',
		failure_stage: null,
		failure_reason: null,
		started_at: startedAt,
		finished_at: new Date(startedAt.getTime() + 9500),
	});
});

test('the Generation is recorded as pending before any work starts', async () => {
	const app = await bootApp();
	const seen: unknown[] = [];
	app.fakes.textModel.beforeReply(async () => {
		seen.push(...(await app.db.selectFrom('generations').select(['subject_name', 'status']).execute()));
	});

	await app.twitch.say(BROADCASTER, '!aisweatling Bob');
	await app.idle();

	expect(seen).toEqual([{ subject_name: 'Bob', status: 'pending' }]);
});

test('when the image model fails the Generation fails and the requester is told', async () => {
	const app = await bootApp({ maxAttempts: 1 });
	app.fakes.imageModel.failNext(new Error('moderation_blocked: no'));

	await app.twitch.say(BROADCASTER, '!aisweatling Bob');
	await app.idle();

	expect(app.fakes.twitchChat.sent).toEqual(['Sorry, TheBroadcaster, I was unable to generate an image for you.']);
	const generation = await app.db.selectFrom('generations').selectAll().executeTakeFirstOrThrow();
	expect(generation).toMatchObject({ status: 'failed', image_id: null, delivery_seq: null });
	expect(generation.completed_at).not.toBeNull();
	const attempt = await app.db.selectFrom('attempts').selectAll().executeTakeFirstOrThrow();
	expect(attempt).toMatchObject({
		outcome: 'failed',
		failure_stage: 'image',
		failure_reason: 'moderation_blocked: no',
	});
	expect(app.fakes.imageHost.uploads).toEqual([]);
});

test('Generations share one queue limited to the configured images per minute', async () => {
	const app = await bootApp({ imagesPerMinute: 2 });

	for (const name of ['one', 'two', 'three']) await app.twitch.say(BROADCASTER, `!aisweatling ${name}`);
	await app.idle();
	expect(app.fakes.imageModel.prompts).toHaveLength(2);

	await app.fakes.clock.advance(59_000);
	await app.idle();
	expect(app.fakes.imageModel.prompts).toHaveLength(2);

	await app.fakes.clock.advance(1_000);
	await app.idle();
	expect(app.fakes.imageModel.prompts).toHaveLength(3);
	expect(app.fakes.twitchChat.sent).toHaveLength(3);
});

test('delivery sequence numbers follow the order Generations succeed in', async () => {
	const app = await bootApp();
	const slow = app.fakes.imageModel.holdNext();

	await app.twitch.say(BROADCASTER, '!aisweatling first');
	await app.twitch.say(BROADCASTER, '!aisweatling second');
	// Uploaded is not yet succeeded: releasing the first before the second has its number would be a race.
	await expect
		.poll(() => app.db.selectFrom('generations').select('subject_name').where('status', '=', 'succeeded').execute())
		.toEqual([{ subject_name: 'second' }]);
	slow.release();
	await app.idle();

	const rows = await app.db.selectFrom('generations').select(['subject_name', 'delivery_seq']).orderBy('id').execute();
	expect(rows).toEqual([
		{ subject_name: 'first', delivery_seq: 2 },
		{ subject_name: 'second', delivery_seq: 1 },
	]);
});

test('!aisweatling from someone who is not a Bot Admin, or without a name, does nothing', async () => {
	const app = await bootApp();

	await app.twitch.say(viewer, '!aisweatling Bob');
	await app.twitch.say(BROADCASTER, '!aisweatling');
	await app.idle();

	expect(app.fakes.twitchChat.sent).toEqual([]);
	expect(await app.db.selectFrom('generations').selectAll().execute()).toEqual([]);
});

test('when Twitch cannot be asked whose name it is, the requester is told and no Generation is made', async () => {
	const app = await bootApp();
	app.fakes.twitchUsers.failNext();

	await app.twitch.say(BROADCASTER, '!aisweatling Bob');
	await app.idle();

	expect(app.fakes.twitchChat.sent).toEqual([
		"Sorry, TheBroadcaster, I couldn't check Bob with Twitch just now. Please try again.",
	]);
	expect(await app.db.selectFrom('generations').selectAll().execute()).toEqual([]);
	expect(app.fakes.textModel.requests).toEqual([]);
});
