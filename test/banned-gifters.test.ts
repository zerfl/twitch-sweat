import { expect, test } from 'vitest';
import { bootApp, type TestApp } from './harness/boot.ts';
import { BROADCASTER } from './harness/twitch.ts';

const viewer = { id: '2001', login: 'cheese_wizard', displayName: 'Cheese_Wizard' };
const gifter = { id: '3001', login: 'big_spender', displayName: 'Big_Spender' };
const gifterRenamed = { id: '3001', login: 'small_spender', displayName: 'Small_Spender' };
const lucky = { id: '3002', login: 'lucky_duck', displayName: 'Lucky_Duck' };

const generations = (app: TestApp) => app.db.selectFrom('generations').selectAll().orderBy('id').execute();
const skipped = (app: TestApp) => app.db.selectFrom('skipped_triggers').selectAll().orderBy('id').execute();

const massGift = async (app: TestApp, from: typeof gifter, communityGiftId: string) => {
	await app.twitch.notice({ type: 'community_sub_gift', chatter: from, tier: '1000', communityGiftId, total: 1 });
	await app.twitch.notice({ type: 'sub_gift', chatter: from, tier: '1000', recipient: lucky, communityGiftId });
	await app.idle();
};

async function bootWithBan() {
	const app = await bootApp();
	app.fakes.twitchUsers.add(gifter);
	await app.twitch.say(BROADCASTER, '!bangifter @Big_Spender');
	return app;
}

test('a Banned Gifter’s gifts make nothing for them or the people they gift to, until they are unbanned', async () => {
	const app = await bootWithBan();

	await massGift(app, gifter, 'gift-1');
	await app.twitch.notice({
		type: 'sub_gift',
		chatter: gifter,
		tier: '1000',
		recipient: viewer,
		communityGiftId: null,
	});
	await app.idle();

	expect(await generations(app)).toEqual([]);
	expect(app.fakes.textModel.requests).toEqual([]);
	expect(await skipped(app)).toMatchObject([
		{ trigger_kind: 'community_sub_gift', recipient_user_id: '3001', gifter_user_id: null, reason: 'banned_gifter' },
		{ trigger_kind: 'sub_gift', recipient_user_id: '3002', gifter_user_id: '3001', reason: 'banned_gifter' },
		{ trigger_kind: 'sub_gift', recipient_user_id: '2001', gifter_user_id: '3001', reason: 'banned_gifter' },
	]);

	await app.twitch.say(BROADCASTER, '!unbangifter big_spender');
	await massGift(app, gifter, 'gift-2');

	expect(await generations(app)).toMatchObject([
		{ trigger_kind: 'community_sub_gift', recipient_user_id: '3001' },
		{ trigger_kind: 'sub_gift', recipient_user_id: '3002', gifter_user_id: '3001' },
	]);
	expect(app.fakes.twitchChat.sent.slice(0, 2)).toEqual([
		'@thebroadcaster Gifter Big_Spender banned. Sub gifts from this user will be ignored.',
		'@thebroadcaster Gifter Big_Spender unbanned.',
	]);
});

test('a ban follows the Gifter through a name change, and does not fall on whoever takes the old name', async () => {
	const app = await bootWithBan();
	const newcomer = { id: '3009', login: 'big_spender', displayName: 'Big_Spender' };

	await massGift(app, gifterRenamed, 'gift-1');
	expect(await generations(app)).toEqual([]);

	await massGift(app, newcomer, 'gift-2');
	expect(await generations(app)).toMatchObject([{ recipient_user_id: '3009' }, { gifter_user_id: '3009' }]);
});

test('a Banned Gifter still gets a Sweatling for their own sub', async () => {
	const app = await bootWithBan();

	await app.twitch.notice({ type: 'resub', chatter: gifter, tier: '1000', isPrime: false, months: 4 });
	await app.idle();

	expect(await generations(app)).toMatchObject([{ trigger_kind: 'resub', recipient_user_id: '3001' }]);
});

test('an opted-out Gifter gets nothing for a mass gift, but the people they gift to do', async () => {
	const app = await bootApp();
	await app.twitch.say(gifter, '!noai');

	await massGift(app, gifter, 'gift-1');

	expect(await generations(app)).toMatchObject([{ trigger_kind: 'sub_gift', recipient_user_id: '3002' }]);
	expect(await skipped(app)).toMatchObject([{ trigger_kind: 'community_sub_gift', reason: 'opted_out' }]);
});

test('!bangifter and !unbangifter are ignored from someone who is not a Bot Admin', async () => {
	const app = await bootWithBan();
	app.fakes.twitchUsers.add(lucky);
	app.fakes.twitchChat.sent.length = 0;

	await app.twitch.say(viewer, '!bangifter lucky_duck');
	await app.twitch.say(viewer, '!unbangifter big_spender');
	await massGift(app, gifter, 'gift-1');
	await app.twitch.notice({ type: 'sub_gift', chatter: lucky, tier: '1000', recipient: viewer, communityGiftId: null });
	await app.idle();

	expect(await generations(app)).toMatchObject([{ gifter_user_id: '3002' }]);
	expect(app.fakes.twitchChat.sent).toHaveLength(1);
});

test('!bangifter and !unbangifter ask for a name when none is given', async () => {
	const app = await bootApp();

	await app.twitch.say(BROADCASTER, '!bangifter');
	await app.twitch.say(BROADCASTER, '!unbangifter');

	expect(app.fakes.twitchChat.sent).toEqual([
		'@thebroadcaster Please provide a username.',
		'@thebroadcaster Please provide a username.',
	]);
	expect(await app.db.selectFrom('banned_gifters').selectAll().execute()).toEqual([]);
});

test('!bangifter bans a name that is not a Twitch account by name, and !unbangifter lifts it', async () => {
	const app = await bootApp();

	await app.twitch.say(BROADCASTER, '!bangifter @Big_Spender');

	expect(app.fakes.twitchChat.sent).toEqual([
		'@thebroadcaster Gifter Big_Spender banned. Sub gifts from this user will be ignored.',
	]);
	const rows = await app.db
		.selectFrom('banned_gifters')
		.select(['twitch_user_id', 'login', 'added_by', 'added_by_user_id'])
		.execute();
	expect(rows).toEqual([
		{ twitch_user_id: null, login: 'big_spender', added_by: 'twitch_user', added_by_user_id: BROADCASTER.id },
	]);
	await massGift(app, gifter, 'gift-1');
	expect(await generations(app)).toEqual([]);

	await app.twitch.say(BROADCASTER, '!bangifter big_spender');
	expect(await app.db.selectFrom('banned_gifters').select('login').execute()).toEqual([{ login: 'big_spender' }]);

	await app.twitch.say(BROADCASTER, '!unbangifter big_spender');
	await massGift(app, gifter, 'gift-2');
	expect(await generations(app)).toHaveLength(2);
});

test('!unbangifter says nothing for someone who is not banned', async () => {
	const app = await bootApp();
	app.fakes.twitchUsers.add(gifter);

	await app.twitch.say(BROADCASTER, '!unbangifter big_spender');

	expect(app.fakes.twitchChat.sent).toEqual([]);
});

test('a Banned Gifter whose account is gone can be unbanned by the name they were last seen under', async () => {
	const app = await bootWithBan();
	app.fakes.twitchUsers.known.length = 0;

	await app.twitch.say(BROADCASTER, '!unbangifter Big_Spender');

	expect(app.fakes.twitchChat.sent.at(-1)).toBe('@thebroadcaster Gifter Big_Spender unbanned.');
	expect(await app.db.selectFrom('banned_gifters').selectAll().execute()).toEqual([]);
});

test('a name-only ban blocks gifts from that name', async () => {
	const app = await bootApp();
	// What the import leaves behind for a Banned Gifter whose account no longer resolves.
	await app.db
		.insertInto('banned_gifters')
		.values({ login: 'big_spender', added_by: 'import', added_at: app.fakes.clock.now() })
		.execute();

	await massGift(app, gifter, 'gift-1');

	expect(await generations(app)).toEqual([]);
});
