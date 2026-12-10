import { sql } from 'kysely';
import { expect, test } from 'vitest';
import { bootApp } from './harness/boot.ts';
import { BROADCASTER } from './harness/twitch.ts';

const attemptsOf = (app: Awaited<ReturnType<typeof bootApp>>) =>
	app.db
		.selectFrom('attempts')
		.select(['number', 'outcome', 'failure_stage', 'failure_reason'])
		.orderBy('number')
		.execute();

test('a failed Attempt is followed by a Retry within the same Generation', async () => {
	const app = await bootApp();
	app.fakes.imageModel.failNext(new Error('moderation_blocked: no'));

	await app.twitch.say(BROADCASTER, '!aisweatling Bob');
	await app.idle();

	const generations = await app.db.selectFrom('generations').select(['status', 'image_id']).execute();
	expect(generations).toEqual([{ status: 'succeeded', image_id: 'img-1' }]);
	expect(await attemptsOf(app)).toEqual([
		{ number: 1, outcome: 'failed', failure_stage: 'image', failure_reason: 'moderation_blocked: no' },
		{ number: 2, outcome: 'succeeded', failure_stage: null, failure_reason: null },
	]);
	expect(app.fakes.twitchChat.sent).toEqual([
		"@thebroadcaster requested generation for @Bob. Here's the sweatling: https://images.test/img-1.png",
	]);
});

test('a Retry gives the text model the name, Meaning and Theme again, with instructions to keep the name out', async () => {
	const app = await bootApp();
	await app.twitch.say(BROADCASTER, '!setmeaning Cheese_Wizard a sorcerer of dairy');
	await app.twitch.say(BROADCASTER, '!settheme Halloween');
	app.fakes.imageModel.failNext(new Error('moderation_blocked: no'));

	await app.twitch.say(BROADCASTER, '!aisweatling Cheese_Wizard oil');
	await app.idle();

	const [first, retry] = app.fakes.textModel.requests;
	expect(first!.input).toContain('Cheese_Wizard');
	expect(first!.instructions).toContain('The name must be visible in the image as lettering');
	expect(retry!.input).toContain('Cheese_Wizard');
	expect(retry!.input).toContain('a sorcerer of dairy');
	expect(retry!.instructions).toContain('# Theme: Halloween');
	expect(retry!.instructions).toContain('oil painting');
	expect(retry!.instructions).not.toContain('The name must be visible in the image as lettering');
	expect(retry!.instructions).toContain('The name must not appear anywhere in your prompt');
});

test("the image model gets the text model's prompt exactly as written, on a Retry too", async () => {
	const app = await bootApp();
	app.fakes.textModel.replyWith('An oil painting of a blue avatar named Blue, cheese everywhere');
	app.fakes.imageModel.failNext(new Error('moderation_blocked: no'));

	await app.twitch.say(BROADCASTER, '!aisweatling Blue oil');
	await app.idle();

	expect(app.fakes.imageModel.prompts).toEqual([
		'An oil painting of a blue avatar named Blue, cheese everywhere',
		'An oil painting of a blue avatar named Blue, cheese everywhere',
	]);
	const attempts = await app.db.selectFrom('attempts').select('prompt').orderBy('number').execute();
	expect(attempts.map((a) => a.prompt)).toEqual(app.fakes.imageModel.prompts);
});

test('when every Attempt fails the Generation fails once and the requester gets an apology', async () => {
	const app = await bootApp({ maxAttempts: 3 });
	app.fakes.textModel.failNext(new Error('refused'));
	app.fakes.imageModel.failNext(new Error('moderation_blocked: no'));
	for (let i = 0; i < 3; i++) app.fakes.imageHost.failNext(new Error('host is down'));

	await app.twitch.say(BROADCASTER, '!aisweatling Bob');
	await app.idle();

	expect(await attemptsOf(app)).toEqual([
		{ number: 1, outcome: 'failed', failure_stage: 'text', failure_reason: 'refused' },
		{ number: 2, outcome: 'failed', failure_stage: 'image', failure_reason: 'moderation_blocked: no' },
		{ number: 3, outcome: 'failed', failure_stage: 'upload', failure_reason: 'host is down' },
	]);
	const generations = await app.db.selectFrom('generations').select(['status', 'image_id']).execute();
	expect(generations).toEqual([{ status: 'failed', image_id: null }]);
	expect(app.fakes.twitchChat.sent).toEqual(['Sorry, thebroadcaster, I was unable to generate an image for you.']);
	// A fourth Attempt would have succeeded.
	expect(app.fakes.textModel.requests).toHaveLength(3);
});

test('a Retry waits its turn in the images-per-minute queue', async () => {
	const app = await bootApp({ imagesPerMinute: 1 });
	app.fakes.imageModel.failNext();

	await app.twitch.say(BROADCASTER, '!aisweatling Bob');
	await app.idle();
	expect(app.fakes.textModel.requests).toHaveLength(1);
	expect(app.fakes.twitchChat.sent).toEqual([]);

	await app.fakes.clock.advance(60_000);
	await app.idle();
	expect(app.fakes.twitchChat.sent).toHaveLength(1);
	expect(await attemptsOf(app)).toMatchObject([{ outcome: 'failed' }, { outcome: 'succeeded' }]);
});

test('a failed upload is tried again with the same image and does not use up an Attempt', async () => {
	const app = await bootApp({ maxAttempts: 1 });
	app.fakes.imageHost.failNext();
	app.fakes.imageHost.failNext();

	await app.twitch.say(BROADCASTER, '!aisweatling Bob');
	await app.idle();

	expect(app.fakes.imageModel.prompts).toHaveLength(1);
	expect(await attemptsOf(app)).toEqual([
		{ number: 1, outcome: 'succeeded', failure_stage: null, failure_reason: null },
	]);
	expect(app.fakes.twitchChat.sent).toEqual([
		"@thebroadcaster requested generation for @Bob. Here's the sweatling: https://images.test/img-1.png",
	]);
});

/** Makes the database refuse the next `times` writes matching `event` on `table` (and `condition`). */
async function refuseWrites(
	app: Awaited<ReturnType<typeof bootApp>>,
	{ table, event, condition = 'true', times }: { table: string; event: string; condition?: string; times: number },
) {
	// A sequence, because its counting survives the rollback of the refused statement.
	await sql`create sequence refused_writes`.execute(app.db);
	await sql
		.raw(
			`create function refuse_write() returns trigger language plpgsql as $$
			begin
				if nextval('refused_writes') <= ${times} then raise exception 'database hiccup'; end if;
				return new;
			end $$`,
		)
		.execute(app.db);
	await sql
		.raw(
			`create trigger refuse_write before ${event} on ${table}
			for each row when (${condition}) execute function refuse_write()`,
		)
		.execute(app.db);
}

test('a database hiccup while recording an Attempt does not lose the Generation', async () => {
	const app = await bootApp();
	await refuseWrites(app, { table: 'attempts', event: 'insert', times: 2 });

	await app.twitch.say(BROADCASTER, '!aisweatling Bob');
	await app.idle();

	expect(await attemptsOf(app)).toMatchObject([{ number: 1, outcome: 'succeeded' }]);
	expect(await app.db.selectFrom('generations').select('status').execute()).toEqual([{ status: 'succeeded' }]);
	expect(app.fakes.twitchChat.sent).toHaveLength(1);
});

test('a database hiccup while recording the success does not lose the Sweatling', async () => {
	const app = await bootApp();
	await refuseWrites(app, { table: 'generations', event: 'update', condition: `new.status = 'succeeded'`, times: 2 });

	await app.twitch.say(BROADCASTER, '!aisweatling Bob');
	await app.idle();

	expect(await app.db.selectFrom('generations').select(['status', 'image_id']).execute()).toEqual([
		{ status: 'succeeded', image_id: 'img-1' },
	]);
	expect(app.fakes.imageModel.prompts).toHaveLength(1);
	expect(app.fakes.twitchChat.sent).toEqual([
		"@thebroadcaster requested generation for @Bob. Here's the sweatling: https://images.test/img-1.png",
	]);
});

test('a database hiccup while recording the final failure still gets the requester their apology', async () => {
	const app = await bootApp({ maxAttempts: 1 });
	await refuseWrites(app, { table: 'generations', event: 'update', condition: `new.status = 'failed'`, times: 2 });
	app.fakes.imageModel.failNext();

	await app.twitch.say(BROADCASTER, '!aisweatling Bob');
	await app.idle();

	expect(await app.db.selectFrom('generations').select('status').execute()).toEqual([{ status: 'failed' }]);
	expect(app.fakes.twitchChat.sent).toEqual(['Sorry, thebroadcaster, I was unable to generate an image for you.']);
});

test('when an Attempt can never be recorded, the Sweatling it made is still delivered', async () => {
	const app = await bootApp();
	await refuseWrites(app, { table: 'attempts', event: 'insert', times: 1000 });

	await app.twitch.say(BROADCASTER, '!aisweatling Bob');
	await app.idle();

	expect(await attemptsOf(app)).toEqual([]);
	expect(await app.db.selectFrom('generations').select('status').execute()).toEqual([{ status: 'succeeded' }]);
	expect(app.fakes.twitchChat.sent).toHaveLength(1);
});
