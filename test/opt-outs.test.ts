import { expect, test } from 'vitest';
import { bootApp, type TestApp } from './harness/boot.ts';
import { BROADCASTER, type NoticeInput } from './harness/twitch.ts';

const viewer = { id: '2001', login: 'cheese_wizard', displayName: 'Cheese_Wizard' };
const renamed = { id: '2001', login: 'curd_sorcerer', displayName: 'Curd_Sorcerer' };
const gifter = { id: '3001', login: 'big_spender', displayName: 'Big_Spender' };

const generations = (app: TestApp) => app.db.selectFrom('generations').selectAll().orderBy('id').execute();
const skipped = (app: TestApp) => app.db.selectFrom('skipped_triggers').selectAll().orderBy('id').execute();

test('!noai and !yesai set and clear the caller’s Opt-out and confirm in chat', async () => {
	const app = await bootApp();

	await app.twitch.say(viewer, '!noai');
	await app.twitch.notice({ type: 'sub', chatter: viewer, tier: '1000', isPrime: false, months: 1 });
	await app.idle();
	expect(await generations(app)).toEqual([]);

	await app.twitch.say(viewer, '!yesai');
	await app.twitch.notice({ type: 'sub', chatter: viewer, tier: '1000', isPrime: false, months: 1 });
	await app.idle();
	expect(await generations(app)).toMatchObject([{ recipient_user_id: '2001', status: 'succeeded' }]);

	expect(app.fakes.twitchChat.sent).toEqual([
		'@Cheese_Wizard You will no longer receive AI sweatlings',
		'@Cheese_Wizard You will now receive AI sweatlings',
		'Thank you @cheese_wizard for subscribing dnkLove This is for you: https://images.test/img-1.png',
	]);
});

test('saying !noai twice still takes one !yesai to undo', async () => {
	const app = await bootApp();

	await app.twitch.say(viewer, '!noai');
	await app.twitch.say(viewer, '!noai');
	await app.twitch.say(viewer, '!yesai');
	await app.twitch.notice({ type: 'pay_it_forward', chatter: viewer });
	await app.idle();

	expect(await generations(app)).toHaveLength(1);
});

const ownNotices: NoticeInput[] = [
	{ type: 'sub', chatter: viewer, tier: '1000', isPrime: false, months: 1 },
	{ type: 'resub', chatter: viewer, tier: '1000', isPrime: false, months: 7 },
	{ type: 'gift_paid_upgrade', chatter: viewer },
	{ type: 'prime_paid_upgrade', chatter: viewer, tier: '1000' },
	{ type: 'pay_it_forward', chatter: viewer },
	{ type: 'community_sub_gift', chatter: viewer, tier: '1000', communityGiftId: 'gift-1', total: 5 },
];

test.for(ownNotices)('an opted-out chatter gets nothing for a $type, and the skip is recorded', async (notice) => {
	const app = await bootApp();
	await app.twitch.say(viewer, '!noai');
	app.fakes.twitchChat.sent.length = 0;

	await app.twitch.notice({ ...notice, messageId: 'notice-1' });
	await app.idle();

	expect(await generations(app)).toEqual([]);
	expect(app.fakes.textModel.requests).toEqual([]);
	expect(app.fakes.twitchChat.sent).toEqual([]);
	expect(await skipped(app)).toMatchObject([
		{
			trigger_kind: notice.type,
			source: 'twitch',
			twitch_message_id: 'notice-1',
			recipient_user_id: '2001',
			reason: 'opted_out',
			created_at: app.fakes.clock.now(),
		},
	]);
});

test('an opted-out recipient of a gifted sub gets nothing; the Gifter is recorded with the skip', async () => {
	const app = await bootApp();
	await app.twitch.say(viewer, '!noai');

	await app.twitch.notice({
		type: 'sub_gift',
		chatter: gifter,
		tier: '1000',
		recipient: viewer,
		communityGiftId: null,
	});
	await app.idle();

	expect(await generations(app)).toEqual([]);
	expect(await skipped(app)).toMatchObject([
		{ trigger_kind: 'sub_gift', recipient_user_id: '2001', gifter_user_id: '3001', reason: 'opted_out' },
	]);
});

test('an Opt-out survives a name change, and the old name is free for someone else', async () => {
	const app = await bootApp();
	const newcomer = { id: '2002', login: 'cheese_wizard', displayName: 'Cheese_Wizard' };
	await app.twitch.say(viewer, '!noai');

	await app.twitch.notice({ type: 'resub', chatter: renamed, tier: '1000', isPrime: false, months: 2 });
	await app.twitch.notice({ type: 'sub', chatter: newcomer, tier: '1000', isPrime: false, months: 1 });
	await app.idle();

	expect(await generations(app)).toMatchObject([{ recipient_user_id: '2002' }]);
	expect(await skipped(app)).toMatchObject([{ recipient_user_id: '2001', reason: 'opted_out' }]);
});

test('!yesai under a new name clears the Opt-out made under the old one', async () => {
	const app = await bootApp();
	await app.twitch.say(viewer, '!noai');

	await app.twitch.say(renamed, '!yesai');
	await app.twitch.notice({ type: 'sub', chatter: renamed, tier: '1000', isPrime: false, months: 1 });
	await app.idle();

	expect(await generations(app)).toMatchObject([{ subject_name: 'Curd_Sorcerer', status: 'succeeded' }]);
});

test('a skipped notice delivered twice is recorded once', async () => {
	const app = await bootApp();
	await app.twitch.say(viewer, '!noai');
	const notice = { type: 'pay_it_forward', chatter: viewer, messageId: 'delivered-twice' } as const;

	await app.twitch.notice(notice);
	await app.twitch.notice(notice);

	expect(await skipped(app)).toHaveLength(1);
});

test('a sub gifted anonymously is recorded as skipped for an anonymous Gifter', async () => {
	const app = await bootApp();

	await app.twitch.notice({ type: 'sub_gift', chatter: null, tier: '1000', recipient: viewer, communityGiftId: 'g-9' });

	expect(await skipped(app)).toMatchObject([
		{ trigger_kind: 'sub_gift', recipient_user_id: '2001', gifter_user_id: null, reason: 'anonymous_gifter' },
	]);
});

test('a Manual Generation for an opted-out account is refused and the requester is told why', async () => {
	const app = await bootApp();
	app.fakes.twitchUsers.add(viewer);
	await app.twitch.say(viewer, '!noai');
	app.fakes.twitchChat.sent.length = 0;

	await app.twitch.say(BROADCASTER, '!aisweatling @Cheese_Wizard pixel');
	await app.idle();

	expect(await generations(app)).toEqual([]);
	expect(app.fakes.textModel.requests).toEqual([]);
	expect(app.fakes.twitchChat.sent).toEqual(['@TheBroadcaster Cheese_Wizard does not partake in ai sweatlings.']);
	expect(await skipped(app)).toMatchObject([
		{
			trigger_kind: 'manual',
			source: 'twitch',
			twitch_message_id: null,
			subject_name: 'Cheese_Wizard',
			recipient_user_id: '2001',
			requester_user_id: BROADCASTER.id,
			reason: 'opted_out',
		},
	]);
});

test('a Manual Generation by the new name of an opted-out account is refused too', async () => {
	const app = await bootApp();
	await app.twitch.say(viewer, '!noai');
	app.fakes.twitchUsers.add(renamed);
	app.fakes.twitchChat.sent.length = 0;

	await app.twitch.say(BROADCASTER, '!aisweatling curd_sorcerer');
	await app.idle();

	expect(await generations(app)).toEqual([]);
	expect(app.fakes.twitchChat.sent).toEqual(['@TheBroadcaster curd_sorcerer does not partake in ai sweatlings.']);
});

test('the Generation service itself answers "opted out", whoever asks', async () => {
	const app = await bootApp();
	app.fakes.twitchUsers.add(viewer);
	await app.twitch.say(viewer, '!noai');

	const submission = await app.core.generations.submit({
		kind: 'manual',
		source: 'discord',
		name: 'cheese_wizard',
		style: null,
		requester: null,
	});

	expect(submission).toEqual({ status: 'skipped', reason: 'opted_out' });
	expect(await skipped(app)).toMatchObject([{ source: 'discord', requester_user_id: null, reason: 'opted_out' }]);
});

// What the import leaves behind for an Opt-out whose account no longer resolves.
const nameOnlyOptOut = (app: TestApp, login: string) =>
	app.db.insertInto('opt_outs').values({ login, added_by: 'import', added_at: app.fakes.clock.now() }).execute();

test('a name-only Opt-out blocks that name for subscriptions and Manual Generations until !yesai', async () => {
	const app = await bootApp();
	await nameOnlyOptOut(app, 'cheese_wizard');

	await app.twitch.notice({ type: 'sub', chatter: viewer, tier: '1000', isPrime: false, months: 1 });
	await app.twitch.say(BROADCASTER, '!aisweatling Cheese_Wizard');
	await app.idle();
	expect(await generations(app)).toEqual([]);
	expect(await skipped(app)).toMatchObject([
		{ trigger_kind: 'sub', recipient_user_id: '2001', reason: 'opted_out' },
		{ trigger_kind: 'manual', subject_name: 'Cheese_Wizard', recipient_user_id: null, reason: 'opted_out' },
	]);

	await app.twitch.say(viewer, '!yesai');
	await app.twitch.notice({ type: 'sub', chatter: viewer, tier: '1000', isPrime: false, months: 1 });
	await app.idle();
	expect(await generations(app)).toHaveLength(1);
});
