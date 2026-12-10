import { expect, test } from 'vitest';
import { bootApp, type TestApp } from './harness/boot.ts';
import { OPERATOR_DISCORD_ID } from './harness/discord.ts';
import { BROADCASTER } from './harness/twitch.ts';

const viewer = { id: '2001', login: 'cheese_wizard', displayName: 'Cheese_Wizard' };
const gifter = { id: '3001', login: 'big_spender', displayName: 'Big_Spender' };

const generations = (app: TestApp) =>
	app.db.selectFrom('generations').select(['subject_name', 'status', 'image_id']).orderBy('id').execute();
const skipped = (app: TestApp) => app.db.selectFrom('skipped_triggers').selectAll().orderBy('id').execute();

/** One Generation per minute, and the first minute's is taken: whatever is triggered next waits. */
async function bootWithQueueTaken(options: { maxAttempts?: number } = {}) {
	const app = await bootApp({ imagesPerMinute: 1, ...options });
	await app.twitch.say(BROADCASTER, '!aisweatling first');
	await app.idle();
	app.fakes.twitchChat.sent.length = 0;
	return app;
}

const nextMinute = async (app: TestApp) => {
	await app.fakes.clock.advance(60_000);
	await app.idle();
};

test('someone who opts out while their Generation waits gets no Sweatling, and it counts as skipped, not failed', async () => {
	const app = await bootWithQueueTaken();
	const client = await app.ws();
	await app.twitch.notice({ type: 'sub', chatter: viewer, tier: '1000', isPrime: false, months: 1, messageId: 'n-1' });
	await app.twitch.say(viewer, '!noai');
	app.fakes.twitchChat.sent.length = 0;

	await nextMinute(app);
	await client.sync();

	expect(await generations(app)).toEqual([
		{ subject_name: 'first', status: 'succeeded', image_id: 'img-1' },
		{ subject_name: 'Cheese_Wizard', status: 'skipped', image_id: null },
	]);
	expect(app.fakes.textModel.requests).toHaveLength(1);
	expect(app.fakes.twitchChat.sent).toEqual([]);
	expect(await skipped(app)).toMatchObject([
		{ trigger_kind: 'sub', source: 'twitch', twitch_message_id: 'n-1', recipient_user_id: '2001', reason: 'opted_out' },
	]);
	const announced = await app.db.selectFrom('announcements').select('generation_id').distinct().execute();
	expect(announced).toHaveLength(1);

	expect(client.messages.filter((m) => m.type === 'sweatling')).toEqual([]);
	const listed = (await (await app.get('/sweatlings')).json()) as { sweatlings: { subjectName: string }[] };
	expect(listed.sweatlings.map((s) => s.subjectName)).toEqual(['first']);
	await app.fakes.clock.advance(1);
	const stats = (await (await app.get('/stats')).json()) as {
		generations: { total: number; byOutcome: unknown };
		skippedTriggers: unknown;
		speed: { generationMs: { count: number } };
	};
	expect(stats.generations.total).toBe(1);
	expect(stats.generations.byOutcome).toEqual({ succeeded: 1, failed: 0, pending: 0 });
	expect(stats.skippedTriggers).toEqual([{ reason: 'opted_out', count: 1 }]);
	expect(stats.speed.generationMs.count).toBe(1);
});

test('an Opt-out before a Retry ends a Manual Generation, and the requester is told', async () => {
	const app = await bootApp({ imagesPerMinute: 1 });
	app.fakes.twitchUsers.add(viewer);
	app.fakes.imageModel.failNext();
	await app.twitch.say(BROADCASTER, '!aisweatling cheese_wizard');
	await app.idle();
	await app.twitch.say(viewer, '!noai');
	app.fakes.twitchChat.sent.length = 0;

	await nextMinute(app);

	expect(await generations(app)).toEqual([{ subject_name: 'cheese_wizard', status: 'skipped', image_id: null }]);
	expect(app.fakes.textModel.requests).toHaveLength(1);
	expect(app.fakes.twitchChat.sent).toEqual(['@thebroadcaster cheese_wizard does not partake in ai sweatlings.']);
	expect(await skipped(app)).toMatchObject([
		{ trigger_kind: 'manual', recipient_user_id: '2001', requester_user_id: BROADCASTER.id, reason: 'opted_out' },
	]);
});

test('the Operator is told when the name they asked for opts out before its Generation starts', async () => {
	const app = await bootWithQueueTaken();
	app.fakes.twitchUsers.add(viewer);
	await app.discord.dm(OPERATOR_DISCORD_ID, '!generateimage cheese_wizard');
	await app.twitch.say(viewer, '!noai');
	app.fakes.discord.posts.length = 0;

	await nextMinute(app);

	expect(app.fakes.discord.dms.map((dm) => dm.text)).toEqual(['cheese_wizard has opted out of Sweatlings.']);
	expect(app.fakes.discord.posts).toEqual([]);
});

test('a gift from someone banned while its Generation waits makes no Sweatling', async () => {
	const app = await bootWithQueueTaken();
	app.fakes.twitchUsers.add(gifter);
	await app.twitch.notice({
		type: 'sub_gift',
		chatter: gifter,
		tier: '1000',
		recipient: viewer,
		communityGiftId: null,
	});
	await app.twitch.say(BROADCASTER, '!bangifter big_spender');
	app.fakes.twitchChat.sent.length = 0;

	await nextMinute(app);

	expect((await generations(app))[1]).toEqual({ subject_name: 'Cheese_Wizard', status: 'skipped', image_id: null });
	expect(app.fakes.twitchChat.sent).toEqual([]);
	expect(await skipped(app)).toMatchObject([
		{ trigger_kind: 'sub_gift', recipient_user_id: '2001', gifter_user_id: '3001', reason: 'banned_gifter' },
	]);
});

test('a name-only Opt-out is matched against the Recipient’s login, not their display name', async () => {
	const app = await bootWithQueueTaken();
	const localised = { id: '2001', login: 'cheese_wizard', displayName: 'チーズ' };
	await app.twitch.notice({ type: 'sub', chatter: localised, tier: '1000', isPrime: false, months: 1 });
	await app.db
		.insertInto('opt_outs')
		.values({ login: 'cheese_wizard', added_by: 'import', added_at: app.fakes.clock.now() })
		.execute();

	await nextMinute(app);

	expect((await generations(app))[1]).toEqual({ subject_name: 'チーズ', status: 'skipped', image_id: null });
});

test('a notice redelivered after the person opted out is not recorded as skipped when it already has a Generation', async () => {
	const app = await bootApp();
	const notice = { type: 'sub', chatter: viewer, tier: '1000', isPrime: false, months: 1, messageId: 'n-1' } as const;
	await app.twitch.notice(notice);
	await app.idle();
	await app.twitch.say(viewer, '!noai');

	await app.twitch.notice(notice);

	expect(await skipped(app)).toEqual([]);
});

test('a notice whose Generation was skipped is recorded as skipped once, however often it is redelivered', async () => {
	const app = await bootWithQueueTaken();
	const notice = { type: 'sub', chatter: viewer, tier: '1000', isPrime: false, months: 1, messageId: 'n-1' } as const;
	await app.twitch.notice(notice);
	await app.twitch.say(viewer, '!noai');
	await nextMinute(app);

	await app.twitch.notice(notice);

	expect(await skipped(app)).toHaveLength(1);
});

test('!aisweatling with only an @ for a name is a missing name', async () => {
	const app = await bootApp();

	await app.twitch.say(BROADCASTER, '!aisweatling @');
	await app.idle();

	expect(await generations(app)).toEqual([]);
	expect(app.fakes.textModel.requests).toEqual([]);
	expect(app.fakes.twitchChat.sent).toEqual([]);
});
