import { expect, test } from 'vitest';
import { bootApp, type TestApp } from './harness/boot.ts';
import { BROADCASTER } from './harness/twitch.ts';

const viewer = { id: '2001', login: 'cheese_wizard', displayName: 'Cheese_Wizard' };

const statuses = (app: TestApp) =>
	app.db.selectFrom('generations').select(['subject_name', 'status']).orderBy('id').execute();

test('shutdown lets a running Generation finish and be announced', async () => {
	const app = await bootApp({ stopGraceMs: 25_000 });
	const client = await app.ws();
	const slow = app.fakes.imageModel.holdNext();
	await app.twitch.say(BROADCASTER, '!aisweatling Bob');

	const stopped = app.stop();
	slow.release();
	await client.received(1);
	await stopped;

	expect(await statuses(app)).toEqual([{ subject_name: 'Bob', status: 'succeeded' }]);
	expect(app.fakes.twitchChat.sent).toEqual([
		"@thebroadcaster requested generation for @Bob. Here's the sweatling: https://images.test/img-1.png",
	]);
	expect(app.fakes.discord.posts).toHaveLength(2);
});

test('shutdown stops waiting after the grace period and leaves the Generation pending', async () => {
	const app = await bootApp({ stopGraceMs: 25_000 });
	app.fakes.imageModel.holdNext();
	await app.twitch.say(BROADCASTER, '!aisweatling Bob');

	const stopped = app.stop();
	await app.fakes.clock.advance(25_000);
	await stopped;

	expect(await statuses(app)).toEqual([{ subject_name: 'Bob', status: 'pending' }]);
});

test('a Trigger that arrives during shutdown is kept and made after the restart', async () => {
	const app = await bootApp({ stopGraceMs: 25_000 });
	const slow = app.fakes.imageModel.holdNext();
	await app.twitch.say(BROADCASTER, '!aisweatling Bob');

	const stopped = app.stop();
	await app.twitch.notice({ type: 'sub', chatter: viewer, tier: '1000', isPrime: false, months: 1 });
	slow.release();
	await stopped;
	expect(await statuses(app)).toEqual([
		{ subject_name: 'Bob', status: 'succeeded' },
		{ subject_name: 'Cheese_Wizard', status: 'pending' },
	]);

	await app.restart();
	await app.idle();
	expect((await statuses(app))[1]).toEqual({ subject_name: 'Cheese_Wizard', status: 'succeeded' });
});

test('a Retry that falls due during shutdown is left for after the restart', async () => {
	const app = await bootApp({ stopGraceMs: 25_000 });
	const slow = app.fakes.imageModel.holdNext();
	app.fakes.imageModel.failNext();
	await app.twitch.say(BROADCASTER, '!aisweatling Bob');

	const stopped = app.stop();
	slow.release();
	await stopped;

	expect(app.fakes.textModel.requests).toHaveLength(1);
	expect(await statuses(app)).toEqual([{ subject_name: 'Bob', status: 'pending' }]);
});
