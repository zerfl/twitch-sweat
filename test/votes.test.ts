import { expect, test } from 'vitest';
import { bootApp, type TestApp } from './harness/boot.ts';
import { DISCORD_CHANNELS, OPERATOR_DISCORD_ID, discordAccount } from './harness/discord.ts';
import { BROADCASTER } from './harness/twitch.ts';

const [channelA, channelB] = DISCORD_CHANNELS as [string, string];
const ALICE = discordAccount('7001');
const BEN = discordAccount('7002');

/** Announces one Sweatling: `message-1` in the first channel, `message-2` in the second. */
async function announceSweatling(app: TestApp, name = 'Bob') {
	await app.twitch.say(BROADCASTER, `!aisweatling ${name}`);
	await app.idle();
}

const history = (app: TestApp) =>
	app.db
		.selectFrom('vote_events')
		.select(['generation_id', 'discord_user_id', 'direction', 'event', 'message_id'])
		.orderBy('id')
		.execute();

test('the bot puts a thumbs up and a thumbs down on every Sweatling it announces on Discord', async () => {
	const app = await bootApp();

	await announceSweatling(app);

	expect(app.fakes.discord.reactions.toSorted((a, b) => a.messageId.localeCompare(b.messageId))).toEqual([
		{ channelId: channelA, messageId: 'message-1', emoji: '👍' },
		{ channelId: channelA, messageId: 'message-1', emoji: '👎' },
		{ channelId: channelB, messageId: 'message-2', emoji: '👍' },
		{ channelId: channelB, messageId: 'message-2', emoji: '👎' },
	]);
});

test('a thumbs up is recorded as a Vote on the Sweatling, with who cast it', async () => {
	const app = await bootApp();
	await announceSweatling(app);
	const alice = discordAccount('7001', { username: 'alice', displayName: 'Alice', nickname: 'Ali the Great' });

	await app.discord.react('message-1', '👍', alice);

	const [generation] = await app.db.selectFrom('generations').select('id').execute();
	expect(await history(app)).toEqual([
		{
			generation_id: generation!.id,
			discord_user_id: '7001',
			direction: 'up',
			event: 'cast',
			message_id: 'message-1',
		},
	]);
	expect(
		await app.db
			.selectFrom('discord_users')
			.select(['discord_user_id', 'username', 'display_name', 'server_nickname'])
			.execute(),
	).toEqual([{ discord_user_id: '7001', username: 'alice', display_name: 'Alice', server_nickname: 'Ali the Great' }]);
});

test('taking a thumb back withdraws the Vote, and the history keeps both', async () => {
	const app = await bootApp();
	await announceSweatling(app);

	await app.discord.react('message-1', '👎', ALICE);
	await app.discord.unreact('message-1', '👎', ALICE);

	expect((await history(app)).map(({ direction, event }) => [direction, event])).toEqual([
		['down', 'cast'],
		['down', 'withdrawn'],
	]);
});

test('one account can hold a thumbs up and a thumbs down on the same Sweatling', async () => {
	const app = await bootApp();
	await announceSweatling(app);

	await app.discord.react('message-1', '👍', ALICE);
	await app.discord.react('message-1', '👎', ALICE);

	expect(
		(await history(app)).map(({ discord_user_id, direction, event }) => [discord_user_id, direction, event]),
	).toEqual([
		['7001', 'up', 'cast'],
		['7001', 'down', 'cast'],
	]);
});

test('thumbs in different channels are Votes on the same Sweatling', async () => {
	const app = await bootApp();
	await announceSweatling(app);
	await announceSweatling(app, 'Carol');

	await app.discord.react('message-1', '👍', ALICE);
	await app.discord.react('message-2', '👍', BEN);
	await app.discord.react('message-3', '👍', BEN);

	const sweatlings = await app.db.selectFrom('generations').select('id').orderBy('id').execute();
	const [bob, carol] = sweatlings.map((row) => row.id);
	expect((await history(app)).map((row) => [row.generation_id, row.discord_user_id, row.message_id])).toEqual([
		[bob, '7001', 'message-1'],
		[bob, '7002', 'message-2'],
		[carol, '7002', 'message-3'],
	]);
});

test('thumbs from bots are never Votes', async () => {
	const app = await bootApp();
	await announceSweatling(app);
	const bot = discordAccount('7999', { bot: true });

	await app.discord.react('message-1', '👍', bot);
	await app.discord.unreact('message-1', '👍', bot);

	expect(await history(app)).toEqual([]);
	expect(await app.db.selectFrom('discord_users').selectAll().execute()).toEqual([]);
});

test('only the plain thumbs are Votes', async () => {
	const app = await bootApp();
	await announceSweatling(app);

	await app.discord.react('message-1', '❤️', ALICE);
	await app.discord.react('message-1', '⬆️', ALICE);
	await app.discord.react('message-1', '👍🏽', ALICE);
	await app.discord.react('message-1', '👎', BEN);

	expect((await history(app)).map(({ discord_user_id, direction }) => [discord_user_id, direction])).toEqual([
		['7002', 'down'],
	]);
});

test("a thumb on the Operator's own announcement is not a Vote, and that message gets no thumbs from the bot", async () => {
	const app = await bootApp();

	await app.discord.dm(OPERATOR_DISCORD_ID, '!announce Stream starts at eight');
	await app.discord.react('message-1', '👍', ALICE);

	expect(app.fakes.discord.posts.map((post) => post.text)).toEqual([
		'Stream starts at eight',
		'Stream starts at eight',
	]);
	expect(app.fakes.discord.reactions).toEqual([]);
	expect(await history(app)).toEqual([]);
});

test('an account is stored once and carries the names it had when it last cast a Vote', async () => {
	const app = await bootApp();
	await announceSweatling(app);

	await app.discord.react('message-1', '👍', discordAccount('7001', { username: 'alice', nickname: 'Ali' }));
	await app.fakes.clock.advance(60_000);
	await app.discord.react('message-1', '👎', discordAccount('7001', { username: 'alice_w', nickname: null }));

	const users = await app.db.selectFrom('discord_users').selectAll().execute();
	expect(users.map((user) => [user.username, user.server_nickname])).toEqual([['alice_w', null]]);
	expect(users[0]!.last_seen_at.getTime() - users[0]!.first_seen_at.getTime()).toBe(60_000);
});

test('a withdrawal from an account never seen casting is still recorded', async () => {
	const app = await bootApp();
	await announceSweatling(app);

	await app.discord.unreact('message-1', '👍', ALICE);

	expect((await history(app)).map(({ discord_user_id, event }) => [discord_user_id, event])).toEqual([
		['7001', 'withdrawn'],
	]);
	expect(await app.db.selectFrom('discord_users').selectAll().execute()).toEqual([]);
});

test('when the thumbs cannot be placed the Sweatling still counts as announced and can be voted on', async () => {
	const app = await bootApp();
	app.fakes.discord.failNextReaction();

	await announceSweatling(app);
	await app.discord.react('message-1', '👍', ALICE);

	const rows = await app.db
		.selectFrom('announcements')
		.select(['channel_id', 'status', 'message_id'])
		.where('destination', '=', 'discord')
		.orderBy('message_id')
		.execute();
	expect(rows).toEqual([
		{ channel_id: channelA, status: 'sent', message_id: 'message-1' },
		{ channel_id: channelB, status: 'sent', message_id: 'message-2' },
	]);
	// One thumb was refused; the other three were still placed.
	expect(app.fakes.discord.reactions).toHaveLength(3);
	expect((await history(app)).map((row) => row.event)).toEqual(['cast']);
});

test('a moderator clearing a message withdraws every Vote still standing on it, and no other', async () => {
	const app = await bootApp();
	await announceSweatling(app);
	await app.discord.react('message-1', '👍', ALICE);
	await app.discord.react('message-1', '👎', ALICE);
	await app.discord.unreact('message-1', '👎', ALICE);
	await app.discord.react('message-1', '👎', BEN);
	await app.discord.react('message-2', '👍', BEN);

	await app.discord.clearReactions('message-1');

	// The first five entries are the clicks above; Alice's own withdrawal is the third.
	const cleared = (await history(app)).slice(5);
	expect(cleared.map((row) => [row.discord_user_id, row.direction, row.event, row.message_id])).toEqual([
		['7001', 'up', 'withdrawn', 'message-1'],
		['7002', 'down', 'withdrawn', 'message-1'],
	]);
});

test('a moderator clearing only the thumbs down withdraws only those Votes', async () => {
	const app = await bootApp();
	await announceSweatling(app);
	await app.discord.react('message-1', '👍', ALICE);
	await app.discord.react('message-1', '👎', BEN);

	await app.discord.clearReactions('message-1', '❤️');
	await app.discord.clearReactions('message-1', '👎');

	expect((await history(app)).map((row) => [row.discord_user_id, row.direction, row.event])).toEqual([
		['7001', 'up', 'cast'],
		['7002', 'down', 'cast'],
		['7002', 'down', 'withdrawn'],
	]);
});
