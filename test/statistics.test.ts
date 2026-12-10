import { expect, test } from 'vitest';
import { bootApp, type TestApp } from './harness/boot.ts';
import { OPERATOR_DISCORD_ID } from './harness/discord.ts';
import { BROADCASTER } from './harness/twitch.ts';

const viewer = { id: '2001', login: 'some_viewer', displayName: 'Some_Viewer' };

test('every command use is recorded with command, caller, time and whether it was permitted', async () => {
	const app = await bootApp();

	await app.twitch.say(BROADCASTER, '!ping');
	await app.fakes.clock.advance(5_000);
	await app.twitch.say(viewer, '!PING now');
	await app.twitch.say(viewer, '!myai');
	await app.twitch.say(viewer, 'just chatting');
	await app.twitch.say(viewer, '!nosuchcommand');

	const rows = await app.db.selectFrom('command_invocations').selectAll().orderBy('id').execute();
	expect(rows).toEqual([
		{
			id: 1,
			command: 'ping',
			source: 'twitch',
			caller_user_id: '1000',
			caller_discord_id: null,
			permitted: true,
			created_at: new Date('2026-01-01T00:00:00.000Z'),
		},
		{
			id: 2,
			command: 'ping',
			source: 'twitch',
			caller_user_id: '2001',
			caller_discord_id: null,
			permitted: false,
			created_at: new Date('2026-01-01T00:00:05.000Z'),
		},
		{
			id: 3,
			command: 'myai',
			source: 'twitch',
			caller_user_id: '2001',
			caller_discord_id: null,
			permitted: true,
			created_at: new Date('2026-01-01T00:00:05.000Z'),
		},
	]);
});

test("the Operator's Discord commands are recorded, and a stranger's as not permitted", async () => {
	const app = await bootApp();

	await app.discord.dm(OPERATOR_DISCORD_ID, '!announce hello everyone');
	await app.discord.dm(OPERATOR_DISCORD_ID, '!nosuchcommand');
	await app.discord.dm('900000000000000777', '!addadmin me');
	await app.discord.dm('900000000000000777', 'hi there');

	const rows = await app.db
		.selectFrom('command_invocations')
		.select(['command', 'source', 'caller_user_id', 'caller_discord_id', 'permitted'])
		.orderBy('id')
		.execute();
	expect(rows).toEqual([
		{
			command: 'announce',
			source: 'discord',
			caller_user_id: null,
			caller_discord_id: OPERATOR_DISCORD_ID,
			permitted: true,
		},
		{
			command: 'addadmin',
			source: 'discord',
			caller_user_id: null,
			caller_discord_id: '900000000000000777',
			permitted: false,
		},
	]);
});

const json = async (res: Response) => (await res.json()) as any;
const at = (time: string) => new Date(`${time}Z`);

test('the summary reports uptime for the requested period from process runs and connection changes', async () => {
	const app = await bootApp();
	await app.db
		.insertInto('process_runs')
		.values([
			// Crashed: no stop, only its last heartbeat.
			{ started_at: at('2025-12-31T22:00:00'), last_heartbeat_at: at('2025-12-31T22:30:00'), stopped_at: null },
			{
				started_at: at('2025-12-31T23:00:00'),
				last_heartbeat_at: at('2025-12-31T23:29:30'),
				stopped_at: at('2025-12-31T23:30:00'),
			},
		])
		.execute();
	await app.core.recordConnection({ service: 'twitch', event: 'connected' });
	await app.core.recordConnection({ service: 'twitch', event: 'disconnected' });
	await app.core.recordConnection({ service: 'twitch', event: 'connected' });
	await app.core.recordConnection({ service: 'discord', event: 'connected' });
	// The run this test booted started at 00:00 and is still up.
	await app.fakes.clock.advance(30 * 60_000);

	const whole = await app.get('/stats?from=2025-12-31T22:00:00Z&to=2026-01-01T00:30:00Z');
	expect(whole.status).toBe(200);
	const summary = await json(whole);
	expect(summary.period).toEqual({ from: '2025-12-31T22:00:00.000Z', to: '2026-01-01T00:30:00.000Z' });
	expect(summary.uptime).toEqual({
		periodSeconds: 9000,
		upSeconds: 5400,
		ratio: 0.6,
		processStarts: 3,
		connections: {
			twitch: { connected: 2, disconnected: 1 },
			discord: { connected: 1, disconnected: 0 },
		},
	});

	// Runs are clipped to the period: 22:15-22:30 and 23:00-23:15.
	const part = await json(await app.get('/stats?from=2025-12-31T22:15:00Z&to=2025-12-31T23:15:00Z'));
	expect(part.uptime).toEqual({
		periodSeconds: 3600,
		upSeconds: 1800,
		ratio: 0.5,
		processStarts: 1,
		connections: {
			twitch: { connected: 0, disconnected: 0 },
			discord: { connected: 0, disconnected: 0 },
		},
	});
});

test('without a period the summary covers everything up to now, with uptime since the first start', async () => {
	const app = await bootApp();
	await app.db
		.insertInto('process_runs')
		.values({
			started_at: at('2025-12-31T23:00:00'),
			last_heartbeat_at: at('2025-12-31T23:15:00'),
			stopped_at: at('2025-12-31T23:15:00'),
		})
		.execute();
	await app.fakes.clock.advance(15 * 60_000);

	const summary = await json(await app.get('/stats'));

	expect(summary.period).toEqual({ from: null, to: '2026-01-01T00:15:00.000Z' });
	expect(summary.uptime).toMatchObject({ periodSeconds: 4500, upSeconds: 1800, ratio: 0.4, processStarts: 2 });
});

test('a malformed or backwards period is rejected', async () => {
	const app = await bootApp();

	for (const query of ['from=yesterday', 'to=2026-13-01', 'from=2026-01-02T00:00:00Z&to=2026-01-01T00:00:00Z']) {
		const res = await app.get(`/stats?${query}`);
		expect(res.status, query).toBe(400);
		expect((await json(res)).error, query).toBe('bad_request');
	}
});

const anna = { id: '2002', login: 'anna', displayName: 'Anna' };
const bert = { id: '2003', login: 'bert', displayName: 'Bert' };
const gifter = { id: '3001', login: 'generous', displayName: 'Generous' };

type AttemptSeed = Partial<{
	text: number;
	image: number;
	upload: number;
	failedAt: 'text' | 'image' | 'upload';
}>;

/**
 * One day of recorded activity (2026-01-01) plus one Generation the day before:
 * 1 `sub` for Anna (succeeded), 2 `sub_gift`s from Generous (Anna's succeeded on a Retry, Bert's failed
 * twice), 1 Manual Generation for Bert (succeeded), 1 pending Manual Generation.
 */
async function seedDay(app: TestApp) {
	for (const user of [BROADCASTER, anna, bert, gifter]) await app.twitch.say(user, 'hello');

	const generation = async (
		row: {
			trigger_kind: string;
			subject_name: string;
			recipient_user_id?: string;
			gifter_user_id?: string;
			requester_user_id?: string;
			style: string;
			status: 'pending' | 'succeeded' | 'failed';
			created: string;
			tookSeconds?: number;
		},
		attempts: AttemptSeed[],
	) => {
		const { created, tookSeconds, ...columns } = row;
		const createdAt = at(created);
		const { id } = await app.db
			.insertInto('generations')
			.values({
				...columns,
				source: 'twitch',
				created_at: createdAt,
				completed_at: tookSeconds === undefined ? null : new Date(createdAt.getTime() + tookSeconds * 1000),
			})
			.returning('id')
			.executeTakeFirstOrThrow();
		for (const [index, attempt] of attempts.entries()) {
			const imageCalled = attempt.image !== undefined;
			await app.db
				.insertInto('attempts')
				.values({
					generation_id: id,
					number: index + 1,
					text_model: 'gpt-text',
					image_model: imageCalled ? 'gpt-image' : null,
					text_ms: attempt.text ?? null,
					image_ms: attempt.image ?? null,
					upload_ms: attempt.upload ?? null,
					text_input_tokens: 900,
					text_output_tokens: 150,
					image_input_tokens: imageCalled && attempt.failedAt !== 'image' ? 160 : null,
					image_output_tokens: imageCalled && attempt.failedAt !== 'image' ? 1056 : null,
					outcome: attempt.failedAt ? 'failed' : 'succeeded',
					failure_stage: attempt.failedAt ?? null,
					failure_reason: attempt.failedAt ? 'boom' : null,
					started_at: createdAt,
					finished_at: createdAt,
				})
				.execute();
		}
		return id;
	};

	await generation(
		{
			trigger_kind: 'sub',
			subject_name: 'Bert',
			recipient_user_id: bert.id,
			style: 'pixel',
			status: 'succeeded',
			created: '2025-12-31T10:00:00',
			tookSeconds: 99,
		},
		[{ text: 9000, image: 90000, upload: 9000 }],
	);
	const annaSub = await generation(
		{
			trigger_kind: 'sub',
			subject_name: 'Anna',
			recipient_user_id: anna.id,
			style: 'pixel',
			status: 'succeeded',
			created: '2026-01-01T10:00:00',
			tookSeconds: 20,
		},
		[{ text: 2000, image: 15000, upload: 1000 }],
	);
	const annaGift = await generation(
		{
			trigger_kind: 'sub_gift',
			subject_name: 'Anna',
			recipient_user_id: anna.id,
			gifter_user_id: gifter.id,
			style: 'pixel',
			status: 'succeeded',
			created: '2026-01-01T11:00:00',
			tookSeconds: 60,
		},
		[
			{ text: 1000, image: 5000, failedAt: 'image' },
			{ text: 4000, image: 25000, upload: 3000 },
		],
	);
	const bertGift = await generation(
		{
			trigger_kind: 'sub_gift',
			subject_name: 'Bert',
			recipient_user_id: bert.id,
			gifter_user_id: gifter.id,
			style: 'anime',
			status: 'failed',
			created: '2026-01-01T12:00:00',
			tookSeconds: 40,
		},
		[
			{ text: 1000, failedAt: 'text' },
			{ text: 1000, failedAt: 'text' },
		],
	);
	await generation(
		{
			trigger_kind: 'manual',
			subject_name: 'bert',
			recipient_user_id: bert.id,
			requester_user_id: BROADCASTER.id,
			style: 'anime',
			status: 'succeeded',
			created: '2026-01-01T13:00:00',
			tookSeconds: 30,
		},
		[{ text: 3000, image: 20000, upload: 2000 }],
	);
	await generation(
		{
			trigger_kind: 'manual',
			subject_name: 'Nobody',
			requester_user_id: BROADCASTER.id,
			style: 'watercolor',
			status: 'pending',
			created: '2026-01-01T14:00:00',
		},
		[],
	);

	const skipped = { source: 'twitch' as const, created_at: at('2026-01-01T15:00:00') };
	await app.db
		.insertInto('skipped_triggers')
		.values([
			{ ...skipped, trigger_kind: 'sub', recipient_user_id: bert.id, reason: 'opted_out' },
			{ ...skipped, trigger_kind: 'resub', recipient_user_id: bert.id, reason: 'opted_out' },
			{ ...skipped, trigger_kind: 'sub_gift', recipient_user_id: anna.id, reason: 'anonymous_gifter' },
			{ ...skipped, trigger_kind: 'sub', reason: 'opted_out', created_at: at('2025-12-31T15:00:00') },
		])
		.execute();
	const announced = at('2026-01-01T15:00:00');
	await app.db
		.insertInto('announcements')
		.values([
			{ generation_id: annaSub, destination: 'twitch', status: 'sent', created_at: announced },
			{ generation_id: annaGift, destination: 'twitch', status: 'sent', created_at: announced },
			{ generation_id: bertGift, destination: 'twitch', status: 'muted', created_at: announced },
			{ generation_id: annaSub, destination: 'discord', status: 'failed', created_at: announced },
			{ generation_id: annaSub, destination: 'discord', status: 'sent', created_at: at('2025-12-31T15:00:00') },
		])
		.execute();
}

const DAY = 'from=2026-01-01&to=2026-01-02';

test('the summary counts Generations by Trigger kind and outcome, and Triggers that made none', async () => {
	const app = await bootApp();
	await seedDay(app);

	const summary = await json(await app.get(`/stats?${DAY}`));

	expect(summary.generations).toEqual({
		total: 5,
		byOutcome: { succeeded: 3, failed: 1, pending: 1 },
		byTriggerKind: [
			{ triggerKind: 'manual', succeeded: 1, failed: 0, pending: 1 },
			{ triggerKind: 'sub', succeeded: 1, failed: 0, pending: 0 },
			{ triggerKind: 'sub_gift', succeeded: 1, failed: 1, pending: 0 },
		],
	});
	expect(summary.skippedTriggers).toEqual([
		{ reason: 'opted_out', count: 2 },
		{ reason: 'anonymous_gifter', count: 1 },
	]);
	expect(summary.announcements).toEqual([
		{ destination: 'discord', sent: 0, muted: 0, failed: 1 },
		{ destination: 'twitch', sent: 2, muted: 1, failed: 0 },
	]);
});

test('the summary reports speed per stage, the retry rate and token usage', async () => {
	const app = await bootApp();
	await seedDay(app);

	const summary = await json(await app.get(`/stats?${DAY}`));

	// Worked by hand from the seeded Attempts; percentiles interpolate linearly.
	expect(summary.speed).toEqual({
		textMs: { count: 6, avg: 2000, p50: 1500, p95: 3750 },
		imageMs: { count: 4, avg: 16250, p50: 17500, p95: 24250 },
		uploadMs: { count: 3, avg: 2000, p50: 2000, p95: 2900 },
		generationMs: { count: 4, avg: 37500, p50: 35000, p95: 57000 },
	});
	expect(summary.attempts).toEqual({
		total: 6,
		retries: 2,
		failed: 3,
		// 2 of the 4 Generations that ran needed a Retry.
		retryRate: 0.5,
		failuresByStage: { text: 2, image: 1, upload: 0 },
	});
	expect(summary.tokens).toEqual({
		text: [{ model: 'gpt-text', inputTokens: 5400, outputTokens: 900 }],
		image: [{ model: 'gpt-image', inputTokens: 480, outputTokens: 3168 }],
	});
});

test('the summary reports Style usage, top Recipients, top Gifters and command use', async () => {
	const app = await bootApp();
	await seedDay(app);
	await app.twitch.say(BROADCASTER, '!ping');
	await app.twitch.say(BROADCASTER, '!ping');
	await app.twitch.say(anna, '!ping');
	await app.twitch.say(anna, '!myai');

	const summary = await json(await app.get(`/stats?${DAY}`));

	expect(summary.styles).toEqual([
		{ style: 'anime', count: 2 },
		{ style: 'pixel', count: 2 },
		{ style: 'watercolor', count: 1 },
	]);
	expect(summary.topRecipients).toEqual([
		{ user: anna, sweatlings: 2 },
		{ user: bert, sweatlings: 1 },
	]);
	expect(summary.topGifters).toEqual([{ user: gifter, gifts: 2 }]);
	expect(summary.anonymousGifts).toBe(1);
	expect(summary.commands).toEqual([
		{ command: 'ping', permitted: 2, denied: 1 },
		{ command: 'myai', permitted: 1, denied: 0 },
	]);

	const top = await json(await app.get(`/stats?${DAY}&top=1`));
	expect(top.topRecipients).toEqual([{ user: anna, sweatlings: 2 }]);
	expect((await app.get(`/stats?top=0`)).status).toBe(400);
});

test('the summary of a period with nothing in it is all zeroes', async () => {
	const app = await bootApp();
	await seedDay(app);

	const summary = await json(await app.get('/stats?from=2024-01-01&to=2024-01-02'));

	expect(summary).toEqual({
		period: { from: '2024-01-01T00:00:00.000Z', to: '2024-01-02T00:00:00.000Z' },
		uptime: {
			periodSeconds: 86400,
			upSeconds: 0,
			ratio: 0,
			processStarts: 0,
			connections: { twitch: { connected: 0, disconnected: 0 }, discord: { connected: 0, disconnected: 0 } },
		},
		generations: { total: 0, byOutcome: { succeeded: 0, failed: 0, pending: 0 }, byTriggerKind: [] },
		skippedTriggers: [],
		attempts: { total: 0, retries: 0, failed: 0, retryRate: 0, failuresByStage: { text: 0, image: 0, upload: 0 } },
		speed: {
			textMs: { count: 0, avg: null, p50: null, p95: null },
			imageMs: { count: 0, avg: null, p50: null, p95: null },
			uploadMs: { count: 0, avg: null, p50: null, p95: null },
			generationMs: { count: 0, avg: null, p50: null, p95: null },
		},
		tokens: { text: [], image: [] },
		styles: [],
		topRecipients: [],
		topGifters: [],
		anonymousGifts: 0,
		announcements: [],
		commands: [],
	});
});

test("a person's statistics are served by user ID or login for a period", async () => {
	const app = await bootApp();
	await seedDay(app);
	await app.twitch.say(bert, '!myai');
	await app.twitch.say(bert, '!ping');

	const res = await app.get(`/users/BERT/stats?${DAY}`);

	expect(res.status).toBe(200);
	const stats = await json(res);
	expect(stats).toEqual({
		period: { from: '2026-01-01T00:00:00.000Z', to: '2026-01-02T00:00:00.000Z' },
		user: bert,
		received: {
			total: 2,
			byOutcome: { succeeded: 1, failed: 1, pending: 0 },
			byTriggerKind: [
				{ triggerKind: 'manual', succeeded: 1, failed: 0, pending: 0 },
				{ triggerKind: 'sub_gift', succeeded: 0, failed: 1, pending: 0 },
			],
		},
		firstSweatlingAt: '2026-01-01T13:00:30.000Z',
		lastSweatlingAt: '2026-01-01T13:00:30.000Z',
		styles: [{ style: 'anime', count: 2 }],
		giftsGiven: 0,
		skippedTriggers: [{ reason: 'opted_out', count: 2 }],
		commands: [
			{ command: 'myai', permitted: 1, denied: 0 },
			{ command: 'ping', permitted: 0, denied: 1 },
		],
	});
	expect(await json(await app.get(`/users/${bert.id}/stats?${DAY}`))).toEqual(stats);

	// Without a period, everything up to now counts: the Sweatling of the day before too.
	app.fakes.clock.set(at('2026-01-02T00:00:00'));
	const allTime = await json(await app.get('/users/bert/stats'));
	expect(allTime.received.byOutcome).toEqual({ succeeded: 2, failed: 1, pending: 0 });
	expect(allTime.firstSweatlingAt).toBe('2025-12-31T10:01:39.000Z');
	expect(allTime.styles).toEqual([
		{ style: 'anime', count: 2 },
		{ style: 'pixel', count: 1 },
	]);
});

test("a Gifter's statistics count the gifts that made Sweatlings for others", async () => {
	const app = await bootApp();
	await seedDay(app);

	const stats = await json(await app.get(`/users/generous/stats?${DAY}`));

	expect(stats).toMatchObject({
		user: gifter,
		giftsGiven: 2,
		received: { total: 0, byTriggerKind: [] },
		firstSweatlingAt: null,
		lastSweatlingAt: null,
	});
});

test('statistics for a person nobody has heard of are not found', async () => {
	const app = await bootApp();

	const res = await app.get('/users/nobody/stats');

	expect(res.status).toBe(404);
	expect(await res.json()).toEqual({ error: 'not_found' });
	expect((await app.get('/users/nobody/stats?from=never')).status).toBe(400);
});

test('Twitch and Discord connects and disconnects are recorded', async () => {
	const app = await bootApp();

	await app.core.recordConnection({ service: 'twitch', event: 'connected' });
	await app.fakes.clock.advance(60_000);
	await app.core.recordConnection({ service: 'discord', event: 'connected' });
	await app.core.recordConnection({ service: 'twitch', event: 'disconnected', reason: 'socket closed' });

	const rows = await app.db.selectFrom('connection_events').selectAll().orderBy('id').execute();
	expect(rows).toEqual([
		{ id: 1, service: 'twitch', event: 'connected', reason: null, created_at: new Date('2026-01-01T00:00:00.000Z') },
		{ id: 2, service: 'discord', event: 'connected', reason: null, created_at: new Date('2026-01-01T00:01:00.000Z') },
		{
			id: 3,
			service: 'twitch',
			event: 'disconnected',
			reason: 'socket closed',
			created_at: new Date('2026-01-01T00:01:00.000Z'),
		},
	]);
});

const carl = { id: '2004', login: 'carl', displayName: 'Carl' };
const small = { id: '3002', login: 'small_spender', displayName: 'Small_Spender' };

test('top Gifters counts the subs actually gifted: mass-gift sizes plus single gifts, skipped recipients included, anonymous gifts apart', async () => {
	const app = await bootApp();
	const gift = (chatter: typeof gifter | null, recipient: typeof anna, communityGiftId: string | null) =>
		app.twitch.notice({ type: 'sub_gift', chatter, tier: '1000', recipient, communityGiftId, months: 3 });
	await app.twitch.say(carl, '!noai');

	// Generous: a mass gift of 5, of which the bot sees 3 recipients (one opted out), then 2 single gifts.
	await app.twitch.notice({
		type: 'community_sub_gift',
		chatter: gifter,
		tier: '1000',
		communityGiftId: 'mass-1',
		total: 5,
	});
	for (const recipient of [anna, bert, carl]) await gift(gifter, recipient, 'mass-1');
	await gift(gifter, anna, null);
	await gift(gifter, carl, null);
	// Small_Spender: 1 single gift.
	await gift(small, bert, null);
	// Anonymous: a mass gift of 3 with its 3 gifts, then 1 single gift.
	await app.twitch.notice({
		type: 'community_sub_gift',
		chatter: null,
		tier: '1000',
		communityGiftId: 'mass-2',
		total: 3,
	});
	for (const recipient of [anna, bert, carl]) await gift(null, recipient, 'mass-2');
	await gift(null, anna, null);
	await app.idle();
	await app.fakes.clock.advance(1);

	const summary = await json(await app.get('/stats'));
	expect(summary.topGifters).toEqual([
		{ user: gifter, gifts: 7 },
		{ user: small, gifts: 1 },
	]);
	expect(summary.anonymousGifts).toBe(4);
	expect((await json(await app.get('/users/generous/stats'))).giftsGiven).toBe(7);
	expect((await json(await app.get('/users/carl/stats'))).giftsGiven).toBe(0);

	const stored = await app.db
		.selectFrom('generations')
		.select(['trigger_kind', 'gifter_user_id', 'gift_total', 'months'])
		.where('community_gift_id', '=', 'mass-1')
		.orderBy('id')
		.execute();
	expect(stored).toEqual([
		{ trigger_kind: 'community_sub_gift', gifter_user_id: gifter.id, gift_total: 5, months: null },
		{ trigger_kind: 'sub_gift', gifter_user_id: gifter.id, gift_total: null, months: 3 },
		{ trigger_kind: 'sub_gift', gifter_user_id: gifter.id, gift_total: null, months: 3 },
	]);
	const skips = await app.db
		.selectFrom('skipped_triggers')
		.select(['recipient_user_id', 'community_gift_id', 'reason'])
		.where('community_gift_id', 'is not', null)
		.orderBy('id')
		.execute();
	expect(skips).toEqual([
		{ recipient_user_id: carl.id, community_gift_id: 'mass-1', reason: 'opted_out' },
		{ recipient_user_id: anna.id, community_gift_id: 'mass-2', reason: 'anonymous_gifter' },
		{ recipient_user_id: bert.id, community_gift_id: 'mass-2', reason: 'anonymous_gifter' },
		{ recipient_user_id: carl.id, community_gift_id: 'mass-2', reason: 'anonymous_gifter' },
	]);
});

test('a mass gift whose own Trigger was skipped is counted by the gifts seen from it', async () => {
	const app = await bootApp();
	app.fakes.twitchUsers.add(gifter);
	await app.twitch.say(BROADCASTER, '!bangifter generous');
	await app.twitch.notice({
		type: 'community_sub_gift',
		chatter: gifter,
		tier: '1000',
		communityGiftId: 'mass-1',
		total: 2,
	});
	for (const recipient of [anna, bert]) {
		await app.twitch.notice({ type: 'sub_gift', chatter: gifter, tier: '1000', recipient, communityGiftId: 'mass-1' });
	}
	await app.fakes.clock.advance(1);

	const summary = await json(await app.get('/stats'));

	expect(summary.topGifters).toEqual([{ user: gifter, gifts: 2 }]);
});
