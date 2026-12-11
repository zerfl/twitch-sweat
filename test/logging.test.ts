import { expect, test } from 'vitest';
import { bootApp, type TestApp } from './harness/boot.ts';
import { DISCORD_CHANNELS, OPERATOR_DISCORD_ID } from './harness/discord.ts';
import { BROADCASTER } from './harness/twitch.ts';

const INFO = 30;
const DEBUG = 20;
const WARN = 40;

const viewer = { id: '2001', login: 'cheese_wizard', displayName: 'Cheese_Wizard' };
const gifter = { id: '3001', login: 'big_spender', displayName: 'Big_Spender' };

const lines = (app: TestApp, msg: string) => app.logs.filter((line) => line.msg === msg);
const line = (app: TestApp, msg: string) => {
	const found = lines(app, msg);
	expect(found, msg).toHaveLength(1);
	return found[0]!;
};

test('each step of a Generation is logged at info, tied together by its ID', async () => {
	const app = await bootApp();
	app.fakes.textModel.takes(4_000);
	app.fakes.imageModel.takes(20_000);
	app.fakes.imageHost.takes(2_000);

	await app.twitch.notice({
		type: 'sub_gift',
		chatter: gifter,
		tier: '1000',
		recipient: viewer,
		communityGiftId: null,
	});
	await app.idle();

	const { id } = await app.db.selectFrom('generations').select('id').executeTakeFirstOrThrow();
	const tied = { generationId: id, subjectName: 'Cheese_Wizard' };
	expect(line(app, 'generation accepted')).toMatchObject({
		level: INFO,
		...tied,
		kind: 'sub_gift',
		source: 'twitch',
		recipient: 'cheese_wizard',
		gifter: 'big_spender',
		style: expect.any(String),
		theme: null,
		hasMeaning: false,
	});
	expect(line(app, 'attempt started')).toMatchObject({ level: INFO, ...tied, attempt: 1, retry: false });
	expect(line(app, 'prompt written')).toMatchObject({ level: INFO, ...tied, attempt: 1, textMs: 4_000 });
	expect(line(app, 'image created')).toMatchObject({ level: INFO, ...tied, attempt: 1, imageMs: 20_000 });
	expect(line(app, 'image uploaded')).toMatchObject({
		level: INFO,
		...tied,
		attempt: 1,
		uploadMs: 2_000,
		imageUrl: 'https://images.test/img-1.png',
	});
	expect(line(app, 'generation succeeded')).toMatchObject({ level: INFO, ...tied, totalMs: 26_000 });
});

test('the prompt text is logged at debug only', async () => {
	const app = await bootApp();
	app.fakes.textModel.replyWith('A watercolour of a blue avatar holding a wheel of cheese');

	await app.twitch.say(BROADCASTER, '!aisweatling Cheese_Wizard');
	await app.idle();

	const withPrompt = app.logs.filter((l) => JSON.stringify(l).includes('wheel of cheese'));
	expect(withPrompt).toEqual([
		expect.objectContaining({
			level: DEBUG,
			msg: 'prompt',
			attempt: 1,
			prompt: 'A watercolour of a blue avatar holding a wheel of cheese',
		}),
	]);
});

test('a Retry is logged as one, and a Generation that runs out of Attempts is logged as failed', async () => {
	const app = await bootApp({ maxAttempts: 2 });
	app.fakes.imageModel.failNext(new Error('moderation_blocked: no'));
	app.fakes.imageModel.failNext(new Error('moderation_blocked: no'));

	await app.twitch.say(BROADCASTER, '!aisweatling Bob');
	await app.idle();

	expect(lines(app, 'attempt started').map(({ attempt, retry }) => ({ attempt, retry }))).toEqual([
		{ attempt: 1, retry: false },
		{ attempt: 2, retry: true },
	]);
	expect(line(app, 'generation failed')).toMatchObject({ level: WARN, subjectName: 'Bob', attempts: 2 });
});

test('every Announcement is logged with its destination and outcome', async () => {
	const app = await bootApp();
	app.fakes.discord.failNext();

	await app.twitch.notice({ type: 'sub', chatter: viewer, tier: '1000', months: 1 });
	await app.idle();
	await app.fakes.clock.advance(5_000);

	const { id } = await app.db.selectFrom('generations').select('id').executeTakeFirstOrThrow();
	const announced = lines(app, 'announced').map(
		({ level, generationId, subjectName, destination, status, channelId }) => ({
			level,
			generationId,
			subjectName,
			destination,
			status,
			channelId,
		}),
	);
	expect(announced).toEqual(
		expect.arrayContaining([
			{
				level: INFO,
				generationId: id,
				subjectName: 'Cheese_Wizard',
				destination: 'twitch',
				status: 'sent',
				channelId: undefined,
			},
			{
				level: INFO,
				generationId: id,
				subjectName: 'Cheese_Wizard',
				destination: 'websocket',
				status: 'sent',
				channelId: undefined,
			},
			{
				level: WARN,
				generationId: id,
				subjectName: 'Cheese_Wizard',
				destination: 'discord',
				status: 'failed',
				channelId: expect.any(String),
			},
		]),
	);
	expect(announced).toHaveLength(2 + DISCORD_CHANNELS.length);
});

test('a notice Twitch delivers twice is logged as a duplicate', async () => {
	const app = await bootApp();
	const notice = { type: 'sub', chatter: viewer, tier: '1000', months: 1, messageId: 'notice-1' } as const;

	await app.twitch.notice(notice);
	await app.twitch.notice(notice);
	await app.idle();

	expect(line(app, 'duplicate notice ignored')).toMatchObject({ level: INFO, messageId: 'notice-1', kind: 'sub' });
});

test('command uses are logged, ignored ones included', async () => {
	const app = await bootApp();

	await app.twitch.say(viewer, '!aimute');
	await app.twitch.say(BROADCASTER, '!aimute');
	await app.discord.dm(OPERATOR_DISCORD_ID, '!announce hello');

	expect(
		lines(app, 'command used').map(({ level, command, source, caller, permitted }) => ({
			level,
			command,
			source,
			caller,
			permitted,
		})),
	).toEqual([
		{ level: INFO, command: 'aimute', source: 'twitch', caller: 'cheese_wizard', permitted: false },
		{ level: INFO, command: 'aimute', source: 'twitch', caller: BROADCASTER.login, permitted: true },
		{ level: INFO, command: 'announce', source: 'discord', caller: OPERATOR_DISCORD_ID, permitted: true },
	]);
});

test('a Generation resumed after a restart is logged with its Subject Name and next Attempt', async () => {
	const app = await bootApp({ imagesPerMinute: 1 });
	await app.twitch.say(BROADCASTER, '!aisweatling first');
	await app.twitch.say(BROADCASTER, '!aisweatling Bob');
	await app.idle();

	await app.restart();
	await app.idle();

	expect(line(app, 'resuming pending generation')).toMatchObject({ level: INFO, subjectName: 'Bob', attempt: 1 });
	expect(lines(app, 'generation succeeded').map(({ subjectName, attempt }) => ({ subjectName, attempt }))).toEqual([
		{ subjectName: 'first', attempt: 1 },
		{ subjectName: 'Bob', attempt: 1 },
	]);
});

test('a Generation no longer wanted when its Attempt is due is logged with its Subject Name', async () => {
	const app = await bootApp({ imagesPerMinute: 1 });
	app.fakes.twitchUsers.add(viewer);
	await app.twitch.say(BROADCASTER, '!aisweatling first');
	await app.twitch.say(BROADCASTER, '!aisweatling cheese_wizard');
	await app.idle();

	await app.twitch.say(viewer, '!noai');
	await app.fakes.clock.advance(60_000);
	await app.idle();

	expect(line(app, 'generation skipped: no longer wanted')).toMatchObject({
		level: INFO,
		subjectName: 'cheese_wizard',
		reason: 'opted_out',
	});
});

test('a Manual Generation for someone who opted out is logged as a skipped Trigger', async () => {
	const app = await bootApp();
	app.fakes.twitchUsers.add(viewer);
	await app.twitch.say(viewer, '!noai');

	await app.twitch.say(BROADCASTER, '!aisweatling cheese_wizard');

	expect(line(app, 'trigger skipped')).toMatchObject({
		level: INFO,
		kind: 'manual',
		subjectName: 'cheese_wizard',
		reason: 'opted_out',
	});
});
