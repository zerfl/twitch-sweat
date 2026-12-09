import { expect, test } from 'vitest';
import { bootApp, type TestApp } from './harness/boot.ts';
import { BROADCASTER } from './harness/twitch.ts';

const users = (app: TestApp) => app.db.selectFrom('users').selectAll().orderBy('twitch_user_id').execute();

const viewer = { id: '2001', login: 'some_viewer', displayName: 'Some_Viewer' };
const START = new Date('2026-01-01T00:00:00.000Z');

test('a chatter is stored by user ID with login and display name the first time they are seen', async () => {
	const app = await bootApp();

	await app.twitch.say(viewer, 'hello');

	expect(await users(app)).toEqual([
		{
			twitch_user_id: '2001',
			login: 'some_viewer',
			display_name: 'Some_Viewer',
			first_seen_at: START,
			last_seen_at: START,
		},
	]);
});

test('a renamed chatter keeps their row and gets the new login and display name', async () => {
	const app = await bootApp();
	await app.twitch.say(viewer, 'hello');
	await app.fakes.clock.advance(60_000);

	await app.twitch.say({ id: '2001', login: 'new_name', displayName: 'New_Name' }, '!myai');

	expect(await users(app)).toEqual([
		{
			twitch_user_id: '2001',
			login: 'new_name',
			display_name: 'New_Name',
			first_seen_at: START,
			last_seen_at: new Date('2026-01-01T00:01:00.000Z'),
		},
	]);
});

test('messages typed in another channel of a shared chat are ignored', async () => {
	const app = await bootApp();

	await app.twitch.say(viewer, '!myai', { sourceBroadcasterId: '9999' });
	expect(app.fakes.twitchChat.sent).toEqual([]);
	expect(await users(app)).toEqual([]);

	await app.twitch.say(viewer, '!myai', { sourceBroadcasterId: BROADCASTER.id });
	expect(app.fakes.twitchChat.sent).toHaveLength(1);
});

test('everyone named in a subscription notice is stored, except an anonymous Gifter', async () => {
	const app = await bootApp();
	const gifter = { id: '3001', login: 'gifter', displayName: 'Gifter' };
	const recipient = { id: '3002', login: 'lucky', displayName: 'Lucky' };

	await app.twitch.notice({ type: 'sub', chatter: viewer, tier: '1000', isPrime: false, months: 1 });
	await app.twitch.notice({ type: 'sub_gift', chatter: gifter, tier: '1000', recipient, communityGiftId: null });
	await app.twitch.notice({
		type: 'sub_gift',
		chatter: null,
		tier: '1000',
		recipient: { id: '3003', login: 'luckier', displayName: 'Luckier' },
		communityGiftId: null,
	});
	await app.twitch.notice({
		type: 'sub',
		chatter: { id: '4001', login: 'elsewhere', displayName: 'Elsewhere' },
		tier: '1000',
		isPrime: false,
		months: 1,
		sourceBroadcasterId: '9999',
	});

	expect((await users(app)).map((u) => u.login)).toEqual(['some_viewer', 'gifter', 'lucky', 'luckier']);
});
