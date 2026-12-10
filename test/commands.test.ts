import { expect, test } from 'vitest';
import { bootApp } from './harness/boot.ts';
import { BROADCASTER } from './harness/twitch.ts';

const viewer = { id: '2001', login: 'some_viewer', displayName: 'Some_Viewer' };

test('!myai replies to anyone with their Sweatling link', async () => {
	const app = await bootApp();

	await app.twitch.say(viewer, '!myai');

	expect(app.fakes.twitchChat.sent).toEqual([
		'@some_viewer Check your sweatlings at https://www.curvyspiderwife.com/user/some_viewer or in Discord dnkLove',
	]);
});

test('!ping, !say, !uguu and !quack work for the Broadcaster', async () => {
	const app = await bootApp();

	await app.twitch.say(BROADCASTER, '!ping');
	await app.twitch.say(BROADCASTER, '!say  hello there,  chat ');
	await app.twitch.say(BROADCASTER, '!uguu');
	await app.twitch.say(BROADCASTER, '!QUACK');

	expect(app.fakes.twitchChat.sent).toEqual(['@thebroadcaster pong', 'hello there,  chat', '!uguu', '!quack']);
});

test('!ping, !say, !uguu and !quack are silently ignored for everyone else', async () => {
	const app = await bootApp();

	for (const text of ['!ping', '!say hello', '!uguu', '!quack']) await app.twitch.say(viewer, text);

	expect(app.fakes.twitchChat.sent).toEqual([]);
});

test('the Broadcaster is recognised by user ID, not by name', async () => {
	const app = await bootApp();

	await app.twitch.say({ ...viewer, login: BROADCASTER.login, displayName: BROADCASTER.displayName }, '!ping');
	await app.twitch.say({ ...BROADCASTER, login: 'renamed', displayName: 'Renamed' }, '!ping');

	expect(app.fakes.twitchChat.sent).toEqual(['@renamed pong']);
});

test('!say without text, unknown commands and ordinary chat get no reply', async () => {
	const app = await bootApp();

	await app.twitch.say(BROADCASTER, '!say');
	await app.twitch.say(BROADCASTER, 'ping');
	await app.twitch.say(BROADCASTER, '!nosuchcommand');
	await app.twitch.say(viewer, 'have you tried !myai');

	expect(app.fakes.twitchChat.sent).toEqual([]);
});
