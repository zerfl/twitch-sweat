import { expect, test } from 'vitest';
import { bootApp } from './harness/boot.ts';
import { BROADCASTER } from './harness/twitch.ts';

const attemptsOf = (app: Awaited<ReturnType<typeof bootApp>>) =>
	app.db
		.selectFrom('attempts')
		.select(['number', 'outcome', 'failure_stage', 'failure_reason'])
		.orderBy('number')
		.execute();

test('a failed Attempt is followed by a Retry within the same Generation', async () => {
	const app = await bootApp();
	app.fakes.imageModel.failNext(new Error('moderation_blocked: no'));

	await app.twitch.say(BROADCASTER, '!aisweatling Bob');
	await app.idle();

	const generations = await app.db.selectFrom('generations').select(['status', 'image_id']).execute();
	expect(generations).toEqual([{ status: 'succeeded', image_id: 'img-1' }]);
	expect(await attemptsOf(app)).toEqual([
		{ number: 1, outcome: 'failed', failure_stage: 'image', failure_reason: 'moderation_blocked: no' },
		{ number: 2, outcome: 'succeeded', failure_stage: null, failure_reason: null },
	]);
	expect(app.fakes.twitchChat.sent).toEqual([
		"@TheBroadcaster requested generation for @Bob. Here's the sweatling: https://images.test/img-1.png",
	]);
});

test('when every Attempt fails the Generation fails once and the requester gets an apology', async () => {
	const app = await bootApp({ maxAttempts: 3 });
	app.fakes.textModel.failNext(new Error('refused'));
	app.fakes.imageModel.failNext(new Error('moderation_blocked: no'));
	for (let i = 0; i < 3; i++) app.fakes.imageHost.failNext(new Error('host is down'));

	await app.twitch.say(BROADCASTER, '!aisweatling Bob');
	await app.idle();

	expect(await attemptsOf(app)).toEqual([
		{ number: 1, outcome: 'failed', failure_stage: 'text', failure_reason: 'refused' },
		{ number: 2, outcome: 'failed', failure_stage: 'image', failure_reason: 'moderation_blocked: no' },
		{ number: 3, outcome: 'failed', failure_stage: 'upload', failure_reason: 'host is down' },
	]);
	const generations = await app.db.selectFrom('generations').select(['status', 'image_id']).execute();
	expect(generations).toEqual([{ status: 'failed', image_id: null }]);
	expect(app.fakes.twitchChat.sent).toEqual(['Sorry, TheBroadcaster, I was unable to generate an image for you.']);
	// A fourth Attempt would have succeeded.
	expect(app.fakes.textModel.requests).toHaveLength(3);
});

test('a Retry waits its turn in the images-per-minute queue', async () => {
	const app = await bootApp({ imagesPerMinute: 1 });
	app.fakes.imageModel.failNext();

	await app.twitch.say(BROADCASTER, '!aisweatling Bob');
	await app.idle();
	expect(app.fakes.textModel.requests).toHaveLength(1);
	expect(app.fakes.twitchChat.sent).toEqual([]);

	await app.fakes.clock.advance(60_000);
	await app.idle();
	expect(app.fakes.twitchChat.sent).toHaveLength(1);
	expect(await attemptsOf(app)).toMatchObject([{ outcome: 'failed' }, { outcome: 'succeeded' }]);
});

test('a failed upload is tried again with the same image and does not use up an Attempt', async () => {
	const app = await bootApp({ maxAttempts: 1 });
	app.fakes.imageHost.failNext();
	app.fakes.imageHost.failNext();

	await app.twitch.say(BROADCASTER, '!aisweatling Bob');
	await app.idle();

	expect(app.fakes.imageModel.prompts).toHaveLength(1);
	expect(await attemptsOf(app)).toEqual([
		{ number: 1, outcome: 'succeeded', failure_stage: null, failure_reason: null },
	]);
	expect(app.fakes.twitchChat.sent).toEqual([
		"@TheBroadcaster requested generation for @Bob. Here's the sweatling: https://images.test/img-1.png",
	]);
});
