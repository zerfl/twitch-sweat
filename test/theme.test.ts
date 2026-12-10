import { expect, test } from 'vitest';
import { bootApp } from './harness/boot.ts';
import { BROADCASTER } from './harness/twitch.ts';

const viewer = { id: '4001', login: 'alice', displayName: 'Alice' };

test('a Bot Admin sets the Theme and anyone can ask what it is', async () => {
	const app = await bootApp();

	await app.twitch.say(viewer, '!gettheme');
	await app.twitch.say(BROADCASTER, '!settheme  Spooky Halloween night ');
	await app.twitch.say(viewer, '!gettheme');

	expect(app.fakes.twitchChat.sent).toEqual([
		'@alice No theme set.',
		'@thebroadcaster Theme set to: Spooky Halloween night',
		'@alice Current theme: Spooky Halloween night',
	]);
});

test('!deltheme clears the Theme', async () => {
	const app = await bootApp();
	await app.twitch.say(BROADCASTER, '!settheme Pirates');

	await app.twitch.say(BROADCASTER, '!deltheme');
	await app.twitch.say(BROADCASTER, '!gettheme');

	expect(app.fakes.twitchChat.sent.slice(1)).toEqual([
		'@thebroadcaster Theme removed.',
		'@thebroadcaster No theme set.',
	]);
});

test('!settheme without a text asks for one and keeps the Theme', async () => {
	const app = await bootApp();
	await app.twitch.say(BROADCASTER, '!settheme Pirates');

	await app.twitch.say(BROADCASTER, '!settheme');
	await app.twitch.say(BROADCASTER, '!gettheme');

	expect(app.fakes.twitchChat.sent.slice(1)).toEqual([
		'@thebroadcaster Please provide a theme.',
		'@thebroadcaster Current theme: Pirates',
	]);
});

test('!settheme and !deltheme from someone who is not a Bot Admin are ignored silently', async () => {
	const app = await bootApp();
	await app.twitch.say(BROADCASTER, '!settheme Pirates');

	await app.twitch.say(viewer, '!settheme Ninjas');
	await app.twitch.say(viewer, '!deltheme');
	await app.twitch.say(BROADCASTER, '!gettheme');

	expect(app.fakes.twitchChat.sent.slice(1)).toEqual(['@thebroadcaster Current theme: Pirates']);
});

test('a Generation is made under the Theme of the moment: the text model is told it and the Generation records it', async () => {
	const app = await bootApp();

	await app.twitch.say(BROADCASTER, '!aisweatling Bob');
	await app.twitch.say(BROADCASTER, '!settheme Underwater disco');
	await app.twitch.say(BROADCASTER, '!aisweatling Carol');
	await app.twitch.say(BROADCASTER, '!deltheme');
	await app.twitch.say(BROADCASTER, '!aisweatling Dave');
	await app.idle();

	const generations = await app.db.selectFrom('generations').select(['subject_name', 'theme']).orderBy('id').execute();
	expect(generations).toEqual([
		{ subject_name: 'Bob', theme: null },
		{ subject_name: 'Carol', theme: 'Underwater disco' },
		{ subject_name: 'Dave', theme: null },
	]);
	const themed = app.fakes.textModel.requests.map((request) => request.instructions.includes('Underwater disco'));
	expect(themed).toEqual([false, true, false]);
});

test('the Theme survives a restart', async () => {
	const app = await bootApp();
	await app.twitch.say(BROADCASTER, '!settheme Pirates');

	await app.restart();
	await app.twitch.say(viewer, '!gettheme');

	expect(app.fakes.twitchChat.sent.at(-1)).toBe('@alice Current theme: Pirates');
});
