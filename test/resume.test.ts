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

test('a gifted sub still pending at shutdown is made and announced after the restart, without a second Trigger', async () => {
	const app = await bootApp({ imagesPerMinute: 1 });
	const gifter = { id: '3001', login: 'big_spender', displayName: 'Big_Spender' };
	await app.twitch.say(BROADCASTER, '!aisweatling first');
	await app.twitch.notice({
		type: 'sub_gift',
		chatter: gifter,
		tier: '1000',
		recipient: viewer,
		communityGiftId: 'gift-1',
		messageId: 'notice-1',
	});
	await app.idle();

	await app.restart();
	await app.idle();

	expect(app.fakes.twitchChat.sent[1]).toBe(
		'Thank you @cheese_wizard for subscribing dnkLove This is for you: https://images.test/img-2.png',
	);
	const generations = await app.db
		.selectFrom('generations')
		.select(['trigger_kind', 'twitch_message_id', 'gifter_user_id', 'status'])
		.orderBy('id')
		.execute();
	expect(generations).toEqual([
		{ trigger_kind: 'manual', twitch_message_id: null, gifter_user_id: null, status: 'succeeded' },
		{ trigger_kind: 'sub_gift', twitch_message_id: 'notice-1', gifter_user_id: '3001', status: 'succeeded' },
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

test('a pending Generation is not made after the restart if its Recipient opted out in the meantime', async () => {
	const app = await bootApp({ imagesPerMinute: 1 });
	const gifter = { id: '3001', login: 'big_spender', displayName: 'Big_Spender' };
	await app.twitch.say(BROADCASTER, '!aisweatling first');
	await app.twitch.notice({
		type: 'sub_gift',
		chatter: gifter,
		tier: '1000',
		recipient: viewer,
		communityGiftId: null,
		messageId: 'notice-1',
	});
	await app.idle();
	await app.twitch.say(viewer, '!noai');

	await app.restart();
	await app.idle();

	const generations = await app.db.selectFrom('generations').select(['subject_name', 'status']).orderBy('id').execute();
	expect(generations).toEqual([
		{ subject_name: 'first', status: 'succeeded' },
		{ subject_name: 'Cheese_Wizard', status: 'skipped' },
	]);
	expect(app.fakes.imageModel.prompts).toHaveLength(1);
});
