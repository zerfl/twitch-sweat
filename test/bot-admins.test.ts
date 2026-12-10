import { expect, test } from 'vitest';
import { bootApp, type TestApp } from './harness/boot.ts';
import { BROADCASTER } from './harness/twitch.ts';

const alice = { id: '3001', login: 'alice', displayName: 'Alice' };
const bob = { id: '3002', login: 'bob', displayName: 'Bob' };

async function bootWithUsers(): Promise<TestApp> {
	const app = await bootApp();
	app.fakes.twitchUsers.add(BROADCASTER, alice, bob);
	return app;
}

/** Whether a privileged command from `user` gets an answer. */
async function canRunPrivileged(app: TestApp, user: typeof alice): Promise<boolean> {
	const before = app.fakes.twitchChat.sent.length;
	await app.twitch.say(user, '!ping');
	return app.fakes.twitchChat.sent.length > before;
}

test('!addadmin by the Broadcaster makes the named user a Bot Admin at once', async () => {
	const app = await bootWithUsers();
	expect(await canRunPrivileged(app, alice)).toBe(false);

	await app.twitch.say(BROADCASTER, '!addadmin @Alice');

	expect(app.fakes.twitchChat.sent).toEqual(['@thebroadcaster Alice is now a Bot Admin.']);
	expect(await canRunPrivileged(app, alice)).toBe(true);
});

test('a Bot Admin can add another, and the row records who added them and when', async () => {
	const app = await bootWithUsers();
	await app.twitch.say(BROADCASTER, '!addadmin alice');
	app.fakes.clock.set(new Date('2026-03-04T05:06:07.000Z'));

	await app.twitch.say(alice, '!addadmin bob');

	expect(await canRunPrivileged(app, bob)).toBe(true);
	const row = await app.db
		.selectFrom('bot_admins')
		.selectAll()
		.where('twitch_user_id', '=', bob.id)
		.executeTakeFirstOrThrow();
	expect(row).toEqual({
		twitch_user_id: bob.id,
		added_by: 'twitch_user',
		added_by_user_id: alice.id,
		added_at: new Date('2026-03-04T05:06:07.000Z'),
	});
});

test('!addadmin from someone who is not a Bot Admin is ignored silently', async () => {
	const app = await bootWithUsers();

	await app.twitch.say(alice, '!addadmin bob');
	await app.twitch.say(alice, '!addadmin alice');

	expect(app.fakes.twitchChat.sent).toEqual([]);
	expect(await canRunPrivileged(app, bob)).toBe(false);
	expect(await canRunPrivileged(app, alice)).toBe(false);
});

test('!addadmin says so when the name is not a Twitch user, without asking Twitch about malformed names', async () => {
	const app = await bootWithUsers();

	await app.twitch.say(BROADCASTER, '!addadmin nobody_here');
	await app.twitch.say(BROADCASTER, '!addadmin not-a-login!');
	await app.twitch.say(BROADCASTER, '!addadmin');

	expect(app.fakes.twitchChat.sent).toEqual([
		'@thebroadcaster There is no Twitch user named nobody_here.',
		'@thebroadcaster There is no Twitch user named not-a-login!.',
		'@thebroadcaster Usage: !addadmin <name>',
	]);
	expect(app.fakes.twitchUsers.lookups).toEqual(['nobody_here']);
	expect(await app.db.selectFrom('bot_admins').selectAll().execute()).toEqual([]);
});

test('adding someone who already is a Bot Admin keeps the original row', async () => {
	const app = await bootWithUsers();
	await app.twitch.say(BROADCASTER, '!addadmin alice');
	await app.twitch.say(BROADCASTER, '!addadmin bob');
	app.fakes.twitchChat.sent.length = 0;

	await app.twitch.say(bob, '!addadmin alice');
	await app.twitch.say(bob, '!addadmin thebroadcaster');

	expect(app.fakes.twitchChat.sent).toEqual([
		'@bob Alice is already a Bot Admin.',
		'@bob TheBroadcaster is already a Bot Admin.',
	]);
	const rows = await app.db.selectFrom('bot_admins').select(['twitch_user_id', 'added_by_user_id']).execute();
	expect(rows).toEqual(
		expect.arrayContaining([
			{ twitch_user_id: alice.id, added_by_user_id: BROADCASTER.id },
			{ twitch_user_id: bob.id, added_by_user_id: BROADCASTER.id },
		]),
	);
	expect(rows).toHaveLength(2);
});

test('!deladmin by the Broadcaster takes Bot Admin away at once', async () => {
	const app = await bootWithUsers();
	await app.twitch.say(BROADCASTER, '!addadmin alice');
	app.fakes.twitchChat.sent.length = 0;

	await app.twitch.say(BROADCASTER, '!deladmin Alice');
	await app.twitch.say(BROADCASTER, '!deladmin alice');

	expect(app.fakes.twitchChat.sent).toEqual([
		'@thebroadcaster Alice is no longer a Bot Admin.',
		'@thebroadcaster Alice is not a Bot Admin.',
	]);
	expect(await canRunPrivileged(app, alice)).toBe(false);
});

test('a Bot Admin cannot remove themselves or anyone else', async () => {
	const app = await bootWithUsers();
	await app.twitch.say(BROADCASTER, '!addadmin alice');
	await app.twitch.say(BROADCASTER, '!addadmin bob');
	app.fakes.twitchChat.sent.length = 0;

	await app.twitch.say(alice, '!deladmin alice');
	await app.twitch.say(alice, '!deladmin bob');
	await app.twitch.say(alice, '!deladmin thebroadcaster');

	expect(app.fakes.twitchChat.sent).toEqual([]);
	expect(await canRunPrivileged(app, alice)).toBe(true);
	expect(await canRunPrivileged(app, bob)).toBe(true);
});

test('the Broadcaster is always a Bot Admin and cannot remove themselves', async () => {
	const app = await bootWithUsers();

	await app.twitch.say(BROADCASTER, '!deladmin thebroadcaster');

	expect(app.fakes.twitchChat.sent).toEqual(['@thebroadcaster The Broadcaster is always a Bot Admin.']);
	expect(await canRunPrivileged(app, BROADCASTER)).toBe(true);
});

test('Bot Admin status follows the user ID across a rename', async () => {
	const app = await bootWithUsers();
	await app.twitch.say(BROADCASTER, '!addadmin alice');

	// Alice renames; someone else takes her old name.
	const renamed = { ...alice, login: 'alicia', displayName: 'Alicia' };
	const squatter = { id: '3999', login: 'alice', displayName: 'Alice' };
	app.fakes.twitchUsers.known = [BROADCASTER, renamed, squatter];

	expect(await canRunPrivileged(app, renamed)).toBe(true);
	expect(await canRunPrivileged(app, squatter)).toBe(false);

	app.fakes.twitchChat.sent.length = 0;
	await app.twitch.say(BROADCASTER, '!deladmin alice');
	expect(app.fakes.twitchChat.sent).toEqual(['@thebroadcaster Alice is not a Bot Admin.']);
	expect(await canRunPrivileged(app, renamed)).toBe(true);

	await app.twitch.say(BROADCASTER, '!deladmin alicia');
	expect(await canRunPrivileged(app, renamed)).toBe(false);
});

test('a Bot Admin whose account no longer exists can be removed by the name they were last seen under', async () => {
	const app = await bootWithUsers();
	await app.twitch.say(BROADCASTER, '!addadmin alice');
	app.fakes.twitchUsers.known = [BROADCASTER];
	app.fakes.twitchChat.sent.length = 0;

	await app.twitch.say(BROADCASTER, '!deladmin alice');

	expect(app.fakes.twitchChat.sent).toEqual(['@thebroadcaster Alice is no longer a Bot Admin.']);
	expect(await app.db.selectFrom('bot_admins').selectAll().execute()).toEqual([]);
});

test('Bot Admins survive a restart, and a row removed from the database stops working without one', async () => {
	const app = await bootWithUsers();
	await app.twitch.say(BROADCASTER, '!addadmin alice');

	await app.restart();
	expect(await canRunPrivileged(app, alice)).toBe(true);

	await app.db.deleteFrom('bot_admins').execute();
	expect(await canRunPrivileged(app, alice)).toBe(false);
});
