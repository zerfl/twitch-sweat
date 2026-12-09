import { expect, test } from 'vitest';
import { bootApp, type TestApp } from './harness/boot.ts';
import { BROADCASTER } from './harness/twitch.ts';

const viewer = { id: '2001', login: 'cheese_wizard', displayName: 'Cheese_Wizard' };
const other = { id: '2002', login: 'lucky_duck', displayName: 'Lucky_Duck' };

const subscribes = (app: TestApp, chatter = viewer) =>
	app.twitch.notice({ type: 'sub', chatter, tier: '1000', isPrime: false, months: 1 });

const announcements = (app: TestApp) =>
	app.db
		.selectFrom('announcements as a')
		.innerJoin('generations as g', 'g.id', 'a.generation_id')
		.select(['g.subject_name', 'g.status as generation', 'a.destination', 'a.status'])
		.where('a.destination', '=', 'twitch')
		.orderBy('a.id')
		.execute();

test('the Twitch Announcement of a sub is recorded as sent', async () => {
	const app = await bootApp();

	await subscribes(app);
	await app.idle();

	expect(await announcements(app)).toEqual([
		{ subject_name: 'Cheese_Wizard', generation: 'succeeded', destination: 'twitch', status: 'sent' },
	]);
});

test('an Announcement Twitch refuses is recorded as failed', async () => {
	const app = await bootApp();
	app.fakes.twitchChat.failNext();

	await subscribes(app);
	await app.idle();

	expect(app.fakes.twitchChat.sent).toEqual([]);
	expect(await announcements(app)).toMatchObject([{ destination: 'twitch', status: 'failed' }]);
});

test('while Muted a sub still gets its Sweatling, but neither success nor failure is posted to Twitch chat', async () => {
	const app = await bootApp({ maxAttempts: 1 });

	await app.twitch.say(BROADCASTER, '!mute');
	expect(app.fakes.twitchChat.sent).toEqual([
		'@TheBroadcaster Muted. Sweatlings for subs are no longer announced in Twitch chat.',
	]);

	await subscribes(app, viewer);
	await app.idle();
	app.fakes.imageModel.failNext();
	await subscribes(app, other);
	await app.idle();

	expect(app.fakes.twitchChat.sent).toHaveLength(1);
	expect(app.fakes.imageHost.uploads).toHaveLength(1);
	expect(await announcements(app)).toEqual([
		{ subject_name: 'Cheese_Wizard', generation: 'succeeded', destination: 'twitch', status: 'muted' },
		{ subject_name: 'Lucky_Duck', generation: 'failed', destination: 'twitch', status: 'muted' },
	]);
});

test('while Muted the outcome of a Manual Generation and other command replies are still posted', async () => {
	const app = await bootApp({ maxAttempts: 1 });
	await app.twitch.say(BROADCASTER, '!mute');
	app.fakes.twitchChat.sent.length = 0;

	await app.twitch.say(BROADCASTER, '!aisweatling Bob');
	await app.idle();
	app.fakes.imageModel.failNext();
	await app.twitch.say(BROADCASTER, '!aisweatling Alice');
	await app.idle();
	await app.twitch.say(BROADCASTER, '!ping');

	expect(app.fakes.twitchChat.sent).toEqual([
		"@TheBroadcaster requested generation for @Bob. Here's the sweatling: https://images.test/img-1.png",
		'Sorry, TheBroadcaster, I was unable to generate an image for you.',
		'@TheBroadcaster pong',
	]);
	expect(await announcements(app)).toEqual([
		{ subject_name: 'Bob', generation: 'succeeded', destination: 'twitch', status: 'sent' },
		{ subject_name: 'Alice', generation: 'failed', destination: 'twitch', status: 'sent' },
	]);
});

test('after !unmute subs are announced in Twitch chat again', async () => {
	const app = await bootApp();
	await app.twitch.say(BROADCASTER, '!mute');
	await subscribes(app, viewer);
	await app.idle();

	await app.twitch.say(BROADCASTER, '!unmute');
	await subscribes(app, other);
	await app.idle();

	expect(app.fakes.twitchChat.sent.slice(1)).toEqual([
		'@TheBroadcaster Unmuted. Sweatlings for subs are announced in Twitch chat again.',
		'Thank you @lucky_duck for subscribing dnkLove This is for you: https://images.test/img-2.png',
	]);
	expect(await announcements(app)).toMatchObject([
		{ subject_name: 'Cheese_Wizard', status: 'muted' },
		{ subject_name: 'Lucky_Duck', status: 'sent' },
	]);
});

test('Mute survives a restart', async () => {
	const app = await bootApp();
	await app.twitch.say(BROADCASTER, '!mute');

	await app.restart();
	await subscribes(app);
	await app.idle();

	expect(app.fakes.twitchChat.sent).toHaveLength(1);
	expect(await announcements(app)).toMatchObject([{ status: 'muted' }]);
});

test('!mute and !unmute from someone who is not a Bot Admin are ignored', async () => {
	const app = await bootApp();

	await app.twitch.say(viewer, '!mute');
	await subscribes(app, other);
	await app.idle();
	await app.twitch.say(BROADCASTER, '!mute');
	await app.twitch.say(viewer, '!unmute');
	await subscribes(app, viewer);
	await app.idle();

	expect(app.fakes.twitchChat.sent).toEqual([
		'Thank you @lucky_duck for subscribing dnkLove This is for you: https://images.test/img-1.png',
		'@TheBroadcaster Muted. Sweatlings for subs are no longer announced in Twitch chat.',
	]);
});
