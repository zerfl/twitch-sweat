import { sql } from 'kysely';
import { expect, test, vi } from 'vitest';
import { bootApp, type TestApp } from './harness/boot.ts';
import { DISCORD_CHANNELS, OPERATOR_DISCORD_ID } from './harness/discord.ts';
import { BROADCASTER } from './harness/twitch.ts';

const viewer = { id: '2001', login: 'cheese_wizard', displayName: 'Cheese_Wizard' };
const [channelA, channelB] = DISCORD_CHANNELS as [string, string];

const subscribes = (app: TestApp) =>
	app.twitch.notice({ type: 'sub', chatter: viewer, tier: '1000', isPrime: false, months: 1 });

test('a succeeded Generation is recorded once per destination: Twitch, each Discord channel, WebSocket clients', async () => {
	const app = await bootApp();

	await subscribes(app);
	await app.idle();

	const recorded = await app.db
		.selectFrom('announcements')
		.select(['destination', 'channel_id', 'status'])
		.orderBy('destination')
		.orderBy('channel_id')
		.execute();
	expect(recorded).toEqual([
		{ destination: 'discord', channel_id: channelA, status: 'sent' },
		{ destination: 'discord', channel_id: channelB, status: 'sent' },
		{ destination: 'twitch', channel_id: null, status: 'sent' },
		{ destination: 'websocket', channel_id: null, status: 'sent' },
	]);
});

test('a failed Generation is not recorded as announced to WebSocket clients', async () => {
	const app = await bootApp({ maxAttempts: 1 });
	app.fakes.imageModel.failNext();

	await subscribes(app);
	await app.idle();

	const recorded = await app.db.selectFrom('announcements').select('destination').execute();
	expect(recorded).toEqual([{ destination: 'twitch' }]);
});

test('a Discord channel that does not answer holds back neither Twitch chat nor WebSocket clients', async () => {
	const app = await bootApp();
	const client = await app.ws();
	const stuck = app.fakes.discord.holdNext();

	await subscribes(app);

	await vi.waitFor(() => expect(app.fakes.twitchChat.sent).toHaveLength(1));
	await client.received(1);
	await vi.waitFor(() => expect(app.fakes.discord.posts.map((post) => post.channelId)).toEqual([channelB]));
	stuck.release();
	await app.idle();
	expect(app.fakes.discord.posts).toHaveLength(2);
});

test('when Announcements cannot be recorded, every destination and the Operator are still told', async () => {
	const app = await bootApp();
	const client = await app.ws();
	await sql`drop table announcements`.execute(app.db);

	await subscribes(app);
	await app.discord.dm(OPERATOR_DISCORD_ID, '!generateimage Bob');
	await app.idle();
	await client.sync();

	expect(app.fakes.twitchChat.sent).toHaveLength(1);
	expect(app.fakes.discord.posts.map((post) => post.channelId).sort()).toEqual([
		channelA,
		channelA,
		channelB,
		channelB,
	]);
	expect(app.fakes.discord.dms.map((dm) => dm.text)).toEqual([
		"Here's the sweatling for `Bob`: https://images.test/img-2.png",
	]);
	expect(client.seqs()).toEqual([1, 2]);
});

test('when a skipped Trigger cannot be recorded, the requester is still told and notices are still handled', async () => {
	const app = await bootApp();
	app.fakes.twitchUsers.add(viewer);
	await app.twitch.say(viewer, '!noai');
	await sql`drop table skipped_triggers`.execute(app.db);
	app.fakes.twitchChat.sent.length = 0;

	await app.twitch.say(BROADCASTER, '!aisweatling cheese_wizard');
	await subscribes(app);
	await app.idle();

	expect(app.fakes.twitchChat.sent).toEqual(['@TheBroadcaster cheese_wizard does not partake in ai sweatlings.']);
	expect(await app.db.selectFrom('generations').select('id').execute()).toEqual([]);
});
