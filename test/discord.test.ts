import { expect, test } from 'vitest';
import { bootApp, type TestApp } from './harness/boot.ts';
import { DISCORD_CHANNELS, OPERATOR_DISCORD_ID } from './harness/discord.ts';
import { BROADCASTER } from './harness/twitch.ts';

const [channelA, channelB] = DISCORD_CHANNELS as [string, string];

test('a succeeded Generation is posted to every configured Discord channel', async () => {
	const app = await bootApp();

	await app.twitch.say(BROADCASTER, '!aisweatling Bob');
	await app.idle();

	const text = "@thebroadcaster requested generation for `Bob`. Here's the sweatling: https://images.test/img-1.png";
	expect(app.fakes.discord.posts).toEqual([
		{ channelId: channelA, text },
		{ channelId: channelB, text },
	]);
});

test('a subscription-triggered Sweatling is posted to Discord with thanks for subscribing or for gifting', async () => {
	const app = await bootApp();
	const subscriber = { id: '2001', login: 'cheese_wizard', displayName: 'Cheese_Wizard' };
	const gifter = { id: '3001', login: 'big_spender', displayName: 'Big_Spender' };

	await app.twitch.notice({ type: 'sub', chatter: subscriber, tier: '1000', isPrime: false, months: 1 });
	await app.idle();
	await app.twitch.notice({
		type: 'community_sub_gift',
		chatter: gifter,
		tier: '1000',
		communityGiftId: 'gift-1',
		total: 5,
	});
	await app.idle();

	expect(app.fakes.discord.posts.filter((post) => post.channelId === channelA).map((post) => post.text)).toEqual([
		"Thank you `cheese_wizard` for subscribing. Here's your sweatling: https://images.test/img-1.png",
		"Thank you `big_spender` for gifting. Here's your sweatling: https://images.test/img-2.png",
	]);
});

test('a failed Generation is not posted to Discord', async () => {
	const app = await bootApp({ maxAttempts: 1 });
	app.fakes.imageModel.failNext();

	await app.twitch.say(BROADCASTER, '!aisweatling Bob');
	await app.idle();

	expect(app.fakes.discord.posts).toEqual([]);
});

test('a channel that cannot be reached does not keep the others from being told', async () => {
	const app = await bootApp();
	app.fakes.discord.failNext();

	await app.twitch.say(BROADCASTER, '!aisweatling Bob');
	await app.idle();

	expect(app.fakes.discord.posts.map((post) => post.channelId)).toEqual([channelB]);
});

test('each Discord Announcement is recorded per channel as sent or failed, and Mute does not withhold it', async () => {
	const app = await bootApp();
	await app.twitch.say(BROADCASTER, '!mute');
	app.fakes.discord.failNext();

	await app.twitch.notice({
		type: 'sub',
		chatter: { id: '2001', login: 'cheese_wizard', displayName: 'Cheese_Wizard' },
		tier: '1000',
		isPrime: false,
		months: 1,
	});
	await app.idle();

	expect(app.fakes.discord.posts.map((post) => post.channelId)).toEqual([channelB]);
	const recorded = await app.db
		.selectFrom('announcements')
		.select(['channel_id', 'status'])
		.where('destination', '=', 'discord')
		.orderBy('channel_id')
		.execute();
	expect(recorded).toEqual([
		{ channel_id: channelA, status: 'failed' },
		{ channel_id: channelB, status: 'sent' },
	]);
});

test('a private message from anyone but the Operator gets the "not monitored" reply and nothing else happens', async () => {
	const app = await bootApp();

	await app.discord.dm('555', '!announce hello');

	expect(app.fakes.discord.dms).toEqual([
		{
			userId: '555',
			text: `This communication channel is not monitored. Please contact <@${OPERATOR_DISCORD_ID}> directly.`,
		},
	]);
	expect(app.fakes.discord.posts).toEqual([]);
});

const operatorWasTold = (app: TestApp) =>
	app.fakes.discord.dms.filter((dm) => dm.userId === OPERATOR_DISCORD_ID).map((dm) => dm.text);

test('!announce from the Operator posts the text to every Discord channel', async () => {
	const app = await bootApp();

	await app.discord.dm(OPERATOR_DISCORD_ID, '!announce Stream starts  at 8, see you there!');

	expect(app.fakes.discord.posts).toEqual([
		{ channelId: channelA, text: 'Stream starts  at 8, see you there!' },
		{ channelId: channelB, text: 'Stream starts  at 8, see you there!' },
	]);
	expect(operatorWasTold(app)).toEqual(['Announcing: Stream starts  at 8, see you there!']);
});

test('!announce without text posts nothing and asks for one', async () => {
	const app = await bootApp();

	await app.discord.dm(OPERATOR_DISCORD_ID, '!announce');

	expect(app.fakes.discord.posts).toEqual([]);
	expect(operatorWasTold(app)).toEqual(['Please provide an announcement.']);
});

test('the Operator is told when a command is not one the bot knows', async () => {
	const app = await bootApp();

	await app.discord.dm(OPERATOR_DISCORD_ID, 'hello?');

	expect(operatorWasTold(app)).toEqual(['Unknown command.']);
});

const viewer = { id: '2001', login: 'cheese_wizard', displayName: 'Cheese_Wizard' };

test('!generateimage starts one Manual Generation per name, announced to Discord and not to Twitch chat', async () => {
	const app = await bootApp();
	app.fakes.twitchUsers.add(viewer);

	await app.discord.dm(OPERATOR_DISCORD_ID, '!generateimage @cheese_wizard Großmeister');
	await app.idle();

	const generations = await app.db.selectFrom('generations').selectAll().orderBy('id').execute();
	expect(generations).toMatchObject([
		{
			trigger_kind: 'manual',
			source: 'discord',
			subject_name: 'cheese_wizard',
			recipient_user_id: '2001',
			requester_user_id: null,
			status: 'succeeded',
		},
		{ trigger_kind: 'manual', source: 'discord', subject_name: 'Großmeister', recipient_user_id: null },
	]);
	const link = (name: string) =>
		`https://images.test/${generations.find((g) => g.subject_name === name)!.image_id}.png`;

	expect(operatorWasTold(app).sort()).toEqual(
		[
			`Here's the sweatling for \`cheese_wizard\`: ${link('cheese_wizard')}`,
			`Here's the sweatling for \`Großmeister\`: ${link('Großmeister')}`,
		].sort(),
	);
	expect(app.fakes.discord.posts.filter((post) => post.channelId === channelA).map((post) => post.text)).toEqual(
		expect.arrayContaining([
			`Thank you \`cheese_wizard\` for subscribing. Here's your sweatling: ${link('cheese_wizard')}`,
			`Thank you \`Großmeister\` for subscribing. Here's your sweatling: ${link('Großmeister')}`,
		]),
	);
	expect(app.fakes.discord.posts).toHaveLength(4);
	expect(app.fakes.twitchChat.sent).toEqual([]);
});

test('the Operator hears about each name as it finishes, while a slower one is still running', async () => {
	const app = await bootApp();
	const slow = app.fakes.imageModel.holdNext();

	await app.discord.dm(OPERATOR_DISCORD_ID, '!generateimage Slowpoke Quickdraw');
	await expect
		.poll(() => operatorWasTold(app))
		.toEqual(["Here's the sweatling for `Quickdraw`: https://images.test/img-1.png"]);

	slow.release();
	await app.idle();
	expect(operatorWasTold(app)).toEqual([
		"Here's the sweatling for `Quickdraw`: https://images.test/img-1.png",
		"Here's the sweatling for `Slowpoke`: https://images.test/img-2.png",
	]);
});

test('the Operator is told which name failed, and the failure is not posted to the channels', async () => {
	const app = await bootApp({ maxAttempts: 1 });
	app.fakes.imageModel.failNext();

	await app.discord.dm(OPERATOR_DISCORD_ID, '!generateimage Bob');
	await app.idle();

	expect(operatorWasTold(app)).toEqual(['Unable to generate image for Bob']);
	expect(app.fakes.discord.posts).toEqual([]);
	expect(app.fakes.twitchChat.sent).toEqual([]);
});

test('!generateimage shares the images-per-minute queue with Twitch-issued Generations', async () => {
	const app = await bootApp({ imagesPerMinute: 2 });

	await app.twitch.say(BROADCASTER, '!aisweatling Ann');
	await app.discord.dm(OPERATOR_DISCORD_ID, '!generateimage Bob Cid');
	await app.idle();
	expect(app.fakes.imageModel.prompts).toHaveLength(2);

	await app.fakes.clock.advance(60_000);
	await app.idle();
	expect(app.fakes.imageModel.prompts).toHaveLength(3);
	expect(operatorWasTold(app)).toHaveLength(2);
});

test('!generateimage without a name starts nothing and says how to use it', async () => {
	const app = await bootApp();

	await app.discord.dm(OPERATOR_DISCORD_ID, '!generateimage');
	await app.idle();

	expect(operatorWasTold(app)).toEqual(['Usage: !generateimage <name> [name…]']);
	expect(await app.db.selectFrom('generations').selectAll().execute()).toEqual([]);
});

test('a name that has opted out gets no Sweatling and the Operator is told, while the other names go ahead', async () => {
	const app = await bootApp();
	app.fakes.twitchUsers.add(viewer);
	await app.twitch.say(viewer, '!noai');

	await app.discord.dm(OPERATOR_DISCORD_ID, '!generateimage cheese_wizard bob');
	await app.idle();

	expect(operatorWasTold(app)).toEqual([
		'cheese_wizard has opted out of Sweatlings.',
		"Here's the sweatling for `bob`: https://images.test/img-1.png",
	]);
	expect(await app.db.selectFrom('generations').select('subject_name').execute()).toEqual([{ subject_name: 'bob' }]);
});

test('a name whose Twitch lookup fails is reported and the other names still start', async () => {
	const app = await bootApp();
	app.fakes.twitchUsers.failNext();

	await app.discord.dm(OPERATOR_DISCORD_ID, '!generateimage ann bob');
	await app.idle();

	expect(operatorWasTold(app)).toEqual([
		'Unable to generate image for ann',
		"Here's the sweatling for `bob`: https://images.test/img-1.png",
	]);
});

const alice = { id: '3001', login: 'alice', displayName: 'Alice' };

/** Whether a privileged chat command from `user` gets an answer. */
async function canRunPrivileged(app: TestApp, user: typeof alice): Promise<boolean> {
	const before = app.fakes.twitchChat.sent.length;
	await app.twitch.say(user, '!ping');
	return app.fakes.twitchChat.sent.length > before;
}

test('!addadmin from the Operator makes the named user a Bot Admin, recorded as added by the Operator', async () => {
	const app = await bootApp();
	app.fakes.twitchUsers.add(alice);

	await app.discord.dm(OPERATOR_DISCORD_ID, '!addadmin @Alice');

	expect(operatorWasTold(app)).toEqual(['Alice is now a Bot Admin.']);
	expect(await canRunPrivileged(app, alice)).toBe(true);
	const row = await app.db.selectFrom('bot_admins').selectAll().executeTakeFirstOrThrow();
	expect(row).toMatchObject({ twitch_user_id: '3001', added_by: 'operator', added_by_user_id: null });

	await app.discord.dm(OPERATOR_DISCORD_ID, '!addadmin alice');
	expect(operatorWasTold(app).at(-1)).toBe('Alice is already a Bot Admin.');
});

test('!deladmin from the Operator removes a Bot Admin', async () => {
	const app = await bootApp();
	app.fakes.twitchUsers.add(alice);
	await app.discord.dm(OPERATOR_DISCORD_ID, '!addadmin alice');

	await app.discord.dm(OPERATOR_DISCORD_ID, '!deladmin alice');

	expect(operatorWasTold(app).at(-1)).toBe('Alice is no longer a Bot Admin.');
	expect(await canRunPrivileged(app, alice)).toBe(false);

	await app.discord.dm(OPERATOR_DISCORD_ID, '!deladmin alice');
	expect(operatorWasTold(app).at(-1)).toBe('Alice is not a Bot Admin.');
});

test('not even the Operator can remove the Broadcaster', async () => {
	const app = await bootApp();
	app.fakes.twitchUsers.add(BROADCASTER);

	await app.discord.dm(OPERATOR_DISCORD_ID, '!deladmin thebroadcaster');

	expect(operatorWasTold(app)).toEqual(['The Broadcaster is always a Bot Admin.']);
	expect(await canRunPrivileged(app, BROADCASTER)).toBe(true);
});

test('!addadmin and !deladmin say so when the name is missing or is not a Twitch account', async () => {
	const app = await bootApp();

	await app.discord.dm(OPERATOR_DISCORD_ID, '!addadmin');
	await app.discord.dm(OPERATOR_DISCORD_ID, '!addadmin @nobody');
	await app.discord.dm(OPERATOR_DISCORD_ID, '!deladmin');
	await app.discord.dm(OPERATOR_DISCORD_ID, '!deladmin nobody');

	expect(operatorWasTold(app)).toEqual([
		'Usage: !addadmin <name>',
		'There is no Twitch user named nobody.',
		'Usage: !deladmin <name>',
		'There is no Twitch user named nobody.',
	]);
	expect(await app.db.selectFrom('bot_admins').selectAll().execute()).toEqual([]);
});
