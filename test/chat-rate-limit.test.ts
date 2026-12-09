import { expect, test } from 'vitest';
import { bootApp } from './harness/boot.ts';
import { BROADCASTER } from './harness/twitch.ts';

const numbered = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => `line ${from + i}`);

test('at most 20 chat messages go out per 30 seconds; the rest follow in order', async () => {
	const app = await bootApp();

	for (const line of numbered(1, 25)) await app.twitch.say(BROADCASTER, `!say ${line}`);
	expect(app.fakes.twitchChat.sent).toEqual(numbered(1, 20));

	await app.fakes.clock.advance(29_999);
	expect(app.fakes.twitchChat.sent).toEqual(numbered(1, 20));

	await app.fakes.clock.advance(1);
	expect(app.fakes.twitchChat.sent).toEqual(numbered(1, 25));
});

test('the limit is a sliding window, not a fixed one', async () => {
	const app = await bootApp();

	for (const line of numbered(1, 10)) await app.twitch.say(BROADCASTER, `!say ${line}`);
	await app.fakes.clock.advance(20_000);
	for (const line of numbered(11, 25)) await app.twitch.say(BROADCASTER, `!say ${line}`);
	expect(app.fakes.twitchChat.sent).toEqual(numbered(1, 20));

	// The first ten leave the window 30 s after they were sent.
	await app.fakes.clock.advance(10_000);
	expect(app.fakes.twitchChat.sent).toEqual(numbered(1, 25));
});

test('a message Twitch refuses does not hold up the ones after it', async () => {
	const app = await bootApp();
	app.fakes.twitchChat.failNext();

	await app.twitch.say(BROADCASTER, '!say lost');
	await app.twitch.say(BROADCASTER, '!say kept');

	expect(app.fakes.twitchChat.sent).toEqual(['kept']);
});

test('messages still waiting at shutdown are not sent', async () => {
	const app = await bootApp();
	for (const line of numbered(1, 21)) await app.twitch.say(BROADCASTER, `!say ${line}`);

	await app.stop();
	await app.fakes.clock.advance(60_000);

	expect(app.fakes.twitchChat.sent).toEqual(numbered(1, 20));
});
