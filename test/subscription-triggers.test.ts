import { expect, test } from 'vitest';
import { bootApp, type TestApp } from './harness/boot.ts';

const viewer = { id: '2001', login: 'cheese_wizard', displayName: 'Cheese_Wizard' };
const gifter = { id: '3001', login: 'big_spender', displayName: 'Big_Spender' };
const lucky = { id: '3002', login: 'lucky_duck', displayName: 'Lucky_Duck' };

const generations = (app: TestApp) => app.db.selectFrom('generations').selectAll().orderBy('id').execute();

test('a sub makes a Sweatling for the chatter and thanks them for subscribing', async () => {
	const app = await bootApp();

	await app.twitch.notice({
		type: 'sub',
		chatter: viewer,
		tier: '2000',
		isPrime: false,
		months: 3,
		messageId: 'notice-sub-1',
	});
	await app.idle();

	expect(await generations(app)).toMatchObject([
		{
			trigger_kind: 'sub',
			source: 'twitch',
			twitch_message_id: 'notice-sub-1',
			subject_name: 'Cheese_Wizard',
			recipient_user_id: '2001',
			requester_user_id: null,
			gifter_user_id: null,
			community_gift_id: null,
			sub_tier: '2000',
			months: 3,
			status: 'succeeded',
		},
	]);
	expect(app.fakes.textModel.requests[0]!.input).toContain('Cheese_Wizard');
	expect(app.fakes.twitchChat.sent).toEqual([
		'Thank you @cheese_wizard for subscribing dnkLove This is for you: https://images.test/img-1.png',
	]);
});

test('a resub makes a new Sweatling each time, with the cumulative months', async () => {
	const app = await bootApp();

	await app.twitch.notice({ type: 'resub', chatter: viewer, tier: '1000', isPrime: true, months: 14 });
	await app.idle();
	await app.twitch.notice({ type: 'resub', chatter: viewer, tier: '1000', isPrime: true, months: 15 });
	await app.idle();

	expect(await generations(app)).toMatchObject([
		{ trigger_kind: 'resub', recipient_user_id: '2001', sub_tier: '1000', months: 14, status: 'succeeded' },
		{ trigger_kind: 'resub', recipient_user_id: '2001', sub_tier: '1000', months: 15, status: 'succeeded' },
	]);
	expect(app.fakes.twitchChat.sent).toEqual([
		'Thank you @cheese_wizard for subscribing dnkLove This is for you: https://images.test/img-1.png',
		'Thank you @cheese_wizard for subscribing dnkLove This is for you: https://images.test/img-2.png',
	]);
});

test('upgrading from a gifted or Prime sub to a paid one makes a Sweatling for the chatter', async () => {
	const app = await bootApp();

	await app.twitch.notice({ type: 'gift_paid_upgrade', chatter: viewer });
	await app.idle();
	await app.twitch.notice({ type: 'prime_paid_upgrade', chatter: lucky, tier: '3000' });
	await app.idle();

	expect(await generations(app)).toMatchObject([
		{
			trigger_kind: 'gift_paid_upgrade',
			subject_name: 'Cheese_Wizard',
			recipient_user_id: '2001',
			gifter_user_id: null,
			sub_tier: null,
			months: null,
		},
		{
			trigger_kind: 'prime_paid_upgrade',
			subject_name: 'Lucky_Duck',
			recipient_user_id: '3002',
			gifter_user_id: null,
			sub_tier: '3000',
			months: null,
		},
	]);
	expect(app.fakes.twitchChat.sent).toEqual([
		'Thank you @cheese_wizard for subscribing dnkLove This is for you: https://images.test/img-1.png',
		'Thank you @lucky_duck for subscribing dnkLove This is for you: https://images.test/img-2.png',
	]);
});

test('a sub gifted by a named Gifter makes a Sweatling for the recipient and stores the Gifter', async () => {
	const app = await bootApp();

	await app.twitch.notice({ type: 'sub_gift', chatter: gifter, tier: '1000', recipient: lucky, communityGiftId: null });
	await app.idle();

	expect(await generations(app)).toMatchObject([
		{
			trigger_kind: 'sub_gift',
			subject_name: 'Lucky_Duck',
			recipient_user_id: '3002',
			gifter_user_id: '3001',
			community_gift_id: null,
			sub_tier: '1000',
			status: 'succeeded',
		},
	]);
	expect(app.fakes.twitchChat.sent).toEqual([
		'Thank you @lucky_duck for subscribing dnkLove This is for you: https://images.test/img-1.png',
	]);
});

test('a sub gifted anonymously makes nothing', async () => {
	const app = await bootApp();

	await app.twitch.notice({ type: 'sub_gift', chatter: null, tier: '1000', recipient: lucky, communityGiftId: null });
	await app.idle();

	expect(await generations(app)).toEqual([]);
	expect(app.fakes.textModel.requests).toEqual([]);
	expect(app.fakes.twitchChat.sent).toEqual([]);
});

test('a mass gift makes one Sweatling for the Gifter and one for each recipient, linked by the community gift ID', async () => {
	const app = await bootApp();

	await app.twitch.notice({
		type: 'community_sub_gift',
		chatter: gifter,
		tier: '1000',
		communityGiftId: 'gift-77',
		total: 2,
	});
	await app.idle();
	for (const recipient of [lucky, viewer]) {
		await app.twitch.notice({ type: 'sub_gift', chatter: gifter, tier: '1000', recipient, communityGiftId: 'gift-77' });
	}
	await app.idle();

	expect(await generations(app)).toMatchObject([
		{
			trigger_kind: 'community_sub_gift',
			subject_name: 'Big_Spender',
			recipient_user_id: '3001',
			gifter_user_id: '3001',
			community_gift_id: 'gift-77',
			sub_tier: '1000',
		},
		{ trigger_kind: 'sub_gift', recipient_user_id: '3002', gifter_user_id: '3001', community_gift_id: 'gift-77' },
		{ trigger_kind: 'sub_gift', recipient_user_id: '2001', gifter_user_id: '3001', community_gift_id: 'gift-77' },
	]);
	expect(app.fakes.twitchChat.sent[0]).toBe(
		'Thank you @big_spender for gifting dnkLove This is for you: https://images.test/img-1.png',
	);
	expect(app.fakes.twitchChat.sent).toHaveLength(3);
});

test('an anonymous mass gift makes one Sweatling for "Anonymous" and none for its recipients', async () => {
	const app = await bootApp();

	await app.twitch.notice({
		type: 'community_sub_gift',
		chatter: null,
		tier: '1000',
		communityGiftId: 'gift-78',
		total: 1,
	});
	await app.twitch.notice({
		type: 'sub_gift',
		chatter: null,
		tier: '1000',
		recipient: lucky,
		communityGiftId: 'gift-78',
	});
	await app.idle();

	expect(await generations(app)).toMatchObject([
		{
			trigger_kind: 'community_sub_gift',
			subject_name: 'Anonymous',
			recipient_user_id: null,
			gifter_user_id: null,
			community_gift_id: 'gift-78',
			status: 'succeeded',
		},
	]);
	expect(app.fakes.textModel.requests[0]!.input).toContain('Anonymous');
	expect(app.fakes.twitchChat.sent).toEqual([
		'Thank you @Anonymous for gifting dnkLove This is for you: https://images.test/img-1.png',
	]);
});

test('paying a gift forward makes a Sweatling for the chatter, thanked as Gifter', async () => {
	const app = await bootApp();

	await app.twitch.notice({ type: 'pay_it_forward', chatter: viewer });
	await app.idle();

	expect(await generations(app)).toMatchObject([
		{
			trigger_kind: 'pay_it_forward',
			subject_name: 'Cheese_Wizard',
			recipient_user_id: '2001',
			gifter_user_id: '2001',
			status: 'succeeded',
		},
	]);
	expect(app.fakes.twitchChat.sent).toEqual([
		'Thank you @cheese_wizard for gifting dnkLove This is for you: https://images.test/img-1.png',
	]);
});

test('subs that happened in another channel of a shared chat make nothing', async () => {
	const app = await bootApp();

	await app.twitch.notice({
		type: 'sub',
		chatter: viewer,
		tier: '1000',
		isPrime: false,
		months: 1,
		sourceBroadcasterId: '9999',
	});
	await app.idle();

	expect(await generations(app)).toEqual([]);
	expect(app.fakes.twitchChat.sent).toEqual([]);
});

test('a notice delivered twice makes one Generation and one Announcement', async () => {
	const app = await bootApp();
	const notice = {
		type: 'sub',
		chatter: viewer,
		tier: '1000',
		isPrime: false,
		months: 1,
		messageId: 'delivered-twice',
	} as const;

	await app.twitch.notice(notice);
	await app.twitch.notice(notice);
	await app.idle();
	await app.twitch.notice(notice);
	await app.idle();

	expect(await generations(app)).toHaveLength(1);
	expect(app.fakes.imageModel.prompts).toHaveLength(1);
	expect(app.fakes.twitchChat.sent).toHaveLength(1);
});

test('when the Generation fails the chatter is thanked and told no image could be made', async () => {
	const app = await bootApp({ maxAttempts: 1 });
	app.fakes.imageModel.failNext();

	await app.twitch.notice({ type: 'pay_it_forward', chatter: viewer });
	await app.idle();

	expect(await generations(app)).toMatchObject([{ status: 'failed' }]);
	expect(app.fakes.twitchChat.sent).toEqual([
		'Thank you @cheese_wizard for gifting dnkLove Unfortunately, I was unable to generate an image for you.',
	]);
});
