import { expect, test } from 'vitest';
import { bootApp } from './harness/boot.ts';
import { BROADCASTER } from './harness/twitch.ts';

const viewer = { id: '2001', login: 'cheese_wizard', displayName: 'Cheese_Wizard' };

test('a Generation still pending at shutdown is finished after the restart', async () => {
	const app = await bootApp({ imagesPerMinute: 1 });
	app.fakes.twitchUsers.add(viewer);
	await app.twitch.say(BROADCASTER, '!aisweatling first');
	await app.twitch.say(BROADCASTER, '!aisweatling cheese_wizard pixel');
	await app.idle();
	expect(app.fakes.twitchChat.sent).toHaveLength(1);

	await app.restart();
	await app.idle();

	expect(app.fakes.twitchChat.sent[1]).toBe(
		"@TheBroadcaster requested generation for @cheese_wizard. Here's the sweatling: https://images.test/img-2.png",
	);
	expect(app.fakes.textModel.requests[1]!.input).toContain('cheese_wizard');
	expect(app.fakes.textModel.requests[1]!.instructions).toContain('pixel art');
	const generations = await app.db
		.selectFrom('generations')
		.select(['subject_name', 'recipient_user_id', 'status', 'image_id'])
		.orderBy('id')
		.execute();
	expect(generations).toEqual([
		{ subject_name: 'first', recipient_user_id: null, status: 'succeeded', image_id: 'img-1' },
		{ subject_name: 'cheese_wizard', recipient_user_id: '2001', status: 'succeeded', image_id: 'img-2' },
	]);
});

test('a resumed Generation carries on from the Attempts it already made', async () => {
	const app = await bootApp({ imagesPerMinute: 1, maxAttempts: 2 });
	app.fakes.imageModel.failNext();
	await app.twitch.say(BROADCASTER, '!aisweatling Bob');
	await app.idle();

	app.fakes.imageModel.failNext(new Error('still no'));
	await app.restart();
	await app.idle();

	expect(app.fakes.textModel.requests).toHaveLength(2);
	expect(app.fakes.textModel.requests[1]!.instructions).toContain('The name must not appear anywhere in your prompt');
	const attempts = await app.db.selectFrom('attempts').select(['number', 'failure_reason']).orderBy('number').execute();
	expect(attempts).toEqual([
		{ number: 1, failure_reason: 'image model failed' },
		{ number: 2, failure_reason: 'still no' },
	]);
	expect(await app.db.selectFrom('generations').select('status').execute()).toEqual([{ status: 'failed' }]);
	expect(app.fakes.twitchChat.sent).toEqual(['Sorry, TheBroadcaster, I was unable to generate an image for you.']);
});

test('a Generation left pending for too long is marked failed at startup instead of being made', async () => {
	const app = await bootApp({ imagesPerMinute: 1 });
	await app.twitch.say(BROADCASTER, '!aisweatling first');
	await app.twitch.say(BROADCASTER, '!aisweatling stale');
	await app.idle();
	await app.stop();

	app.fakes.clock.set(new Date(app.fakes.clock.now().getTime() + 11 * 60_000));
	await app.restart();
	await app.idle();

	const stale = await app.db
		.selectFrom('generations')
		.select(['status', 'completed_at'])
		.where('subject_name', '=', 'stale')
		.executeTakeFirstOrThrow();
	expect(stale).toEqual({ status: 'failed', completed_at: app.fakes.clock.now() });
	expect(app.fakes.textModel.requests).toHaveLength(1);
});
