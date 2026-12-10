import { expect, test } from 'vitest';
import { bootApp, type TestApp } from './harness/boot.ts';
import { BROADCASTER } from './harness/twitch.ts';

const alice = { id: '5001', login: 'alice', displayName: 'Alice' };
const viewer = { id: '5002', login: 'bob', displayName: 'Bob' };

const meaningRows = (app: TestApp) =>
	app.db.selectFrom('meanings').select(['twitch_user_id', 'name', 'meaning']).orderBy('id').execute();

test('a Bot Admin sets a Meaning and anyone can ask for it', async () => {
	const app = await bootApp();
	app.fakes.twitchUsers.add(alice);

	await app.twitch.say(BROADCASTER, '!setmeaning @Alice  Alice in Wonderland, down the rabbit hole');
	await app.twitch.say(viewer, '!getmeaning ALICE');

	expect(app.fakes.twitchChat.sent).toEqual([
		'@TheBroadcaster Meaning for Alice set.',
		"@Bob ALICE means 'Alice in Wonderland, down the rabbit hole' dnkNoted",
	]);
});

test('a Meaning is keyed by Twitch user ID when the name is an account, otherwise by the lowercase name', async () => {
	const app = await bootApp();
	app.fakes.twitchUsers.add(alice);

	await app.twitch.say(BROADCASTER, '!setmeaning Alice a girl');
	await app.twitch.say(BROADCASTER, '!setmeaning Großmeister grand master');

	expect(await meaningRows(app)).toEqual([
		{ twitch_user_id: alice.id, name: null, meaning: 'a girl' },
		{ twitch_user_id: null, name: 'großmeister', meaning: 'grand master' },
	]);
});

test('setting a Meaning again replaces it', async () => {
	const app = await bootApp();
	app.fakes.twitchUsers.add(alice);
	await app.twitch.say(BROADCASTER, '!setmeaning alice a girl');
	await app.twitch.say(BROADCASTER, '!setmeaning nobody_here nothing');

	await app.twitch.say(BROADCASTER, '!setmeaning Alice a lice');
	await app.twitch.say(BROADCASTER, '!setmeaning Nobody_Here no body');

	expect(await meaningRows(app)).toEqual([
		{ twitch_user_id: alice.id, name: null, meaning: 'a lice' },
		{ twitch_user_id: null, name: 'nobody_here', meaning: 'no body' },
	]);
});

test('a Meaning set before the name became an account is replaced by one for the account', async () => {
	const app = await bootApp();
	await app.twitch.say(BROADCASTER, '!setmeaning alice a girl');
	app.fakes.twitchUsers.add(alice);

	await app.twitch.say(viewer, '!getmeaning alice');
	await app.twitch.say(BROADCASTER, '!setmeaning alice a lice');

	expect(app.fakes.twitchChat.sent[1]).toBe("@Bob alice means 'a girl' dnkNoted");
	expect(await meaningRows(app)).toEqual([{ twitch_user_id: alice.id, name: null, meaning: 'a lice' }]);
});

test('a Meaning follows the account across a rename and is not inherited by whoever takes the old name', async () => {
	const app = await bootApp();
	app.fakes.twitchUsers.add(alice);
	await app.twitch.say(BROADCASTER, '!setmeaning alice a girl');
	app.fakes.twitchUsers.known = [
		{ ...alice, login: 'alicia', displayName: 'Alicia' },
		{ id: '5999', login: 'alice', displayName: 'Alice' },
	];
	app.fakes.twitchChat.sent.length = 0;

	await app.twitch.say(viewer, '!getmeaning alicia');
	await app.twitch.say(viewer, '!getmeaning alice');

	expect(app.fakes.twitchChat.sent).toEqual([
		"@Bob alicia means 'a girl' dnkNoted",
		"@Bob alice means 'alice' dnkNoted",
	]);
});

test('!delmeaning removes a Meaning and says so when there is none', async () => {
	const app = await bootApp();
	app.fakes.twitchUsers.add(alice);
	await app.twitch.say(BROADCASTER, '!setmeaning alice a girl');
	await app.twitch.say(BROADCASTER, '!setmeaning Großmeister grand master');
	app.fakes.twitchChat.sent.length = 0;

	await app.twitch.say(BROADCASTER, '!delmeaning @Alice');
	await app.twitch.say(BROADCASTER, '!delmeaning GROSSMEISTER');
	await app.twitch.say(BROADCASTER, '!delmeaning großMeister');
	await app.twitch.say(BROADCASTER, '!delmeaning alice');

	expect(app.fakes.twitchChat.sent).toEqual([
		'@TheBroadcaster Meaning for Alice removed.',
		'@TheBroadcaster Meaning for GROSSMEISTER not found.',
		'@TheBroadcaster Meaning for großMeister removed.',
		'@TheBroadcaster Meaning for alice not found.',
	]);
	expect(await meaningRows(app)).toEqual([]);
});

test('!setmeaning and !delmeaning from someone who is not a Bot Admin are ignored silently', async () => {
	const app = await bootApp();
	app.fakes.twitchUsers.add(alice);
	await app.twitch.say(BROADCASTER, '!setmeaning alice a girl');
	app.fakes.twitchChat.sent.length = 0;

	await app.twitch.say(viewer, '!setmeaning alice something rude');
	await app.twitch.say(viewer, '!delmeaning alice');
	await app.twitch.say(viewer, '!setmeaning');

	expect(app.fakes.twitchChat.sent).toEqual([]);
	expect(await meaningRows(app)).toEqual([{ twitch_user_id: alice.id, name: null, meaning: 'a girl' }]);
});

test('the Meaning commands say what they need when arguments are missing', async () => {
	const app = await bootApp();

	await app.twitch.say(BROADCASTER, '!setmeaning alice');
	await app.twitch.say(BROADCASTER, '!setmeaning');
	await app.twitch.say(BROADCASTER, '!delmeaning');
	await app.twitch.say(BROADCASTER, '!delmeaning alice bob');
	await app.twitch.say(viewer, '!getmeaning');
	await app.twitch.say(viewer, '!getmeaning alice bob');

	expect(app.fakes.twitchChat.sent).toEqual([
		'@TheBroadcaster Please provide a username and a meaning.',
		'@TheBroadcaster Please provide a username and a meaning.',
		'@TheBroadcaster Please provide a username.',
		'@TheBroadcaster Please provide a username.',
		'@Bob Please provide a username.',
		'@Bob Please provide a username.',
	]);
	expect(await meaningRows(app)).toEqual([]);
});

test('the text model is told the Meaning of the name a Sweatling is made for', async () => {
	const app = await bootApp();
	app.fakes.twitchUsers.add(alice);
	await app.twitch.say(BROADCASTER, '!setmeaning alice a girl chasing a white rabbit');
	await app.twitch.say(BROADCASTER, '!setmeaning großmeister a chess grandmaster');
	// Alice renames; the Meaning is hers, not the name's.
	app.fakes.twitchUsers.known = [{ ...alice, login: 'alicia', displayName: 'Alicia' }];

	await app.twitch.say(BROADCASTER, '!aisweatling Alicia');
	await app.twitch.say(BROADCASTER, '!aisweatling GroßMeister');
	await app.twitch.say(BROADCASTER, '!aisweatling alice');
	await app.idle();

	expect(app.fakes.textModel.requests.map((request) => request.input)).toEqual([
		'Name: Alicia\nWhat the name means: a girl chasing a white rabbit',
		'Name: GroßMeister\nWhat the name means: a chess grandmaster',
		'Name: alice',
	]);
});

test('a Sweatling made for a subscription gets the Meaning and the Theme too', async () => {
	const app = await bootApp();
	app.fakes.twitchUsers.add(alice);
	await app.twitch.say(BROADCASTER, '!setmeaning alice a girl chasing a white rabbit');
	await app.twitch.say(BROADCASTER, '!settheme Underwater disco');

	await app.twitch.notice({ type: 'sub', chatter: alice, tier: '1000', isPrime: false, months: 1 });
	await app.idle();

	const [request] = app.fakes.textModel.requests;
	expect(request!.input).toBe('Name: Alice\nWhat the name means: a girl chasing a white rabbit');
	expect(request!.instructions).toContain('# Theme: Underwater disco');
	const generation = await app.db.selectFrom('generations').select('theme').executeTakeFirstOrThrow();
	expect(generation.theme).toBe('Underwater disco');
});

test('Meanings survive a restart', async () => {
	const app = await bootApp();
	await app.twitch.say(BROADCASTER, '!setmeaning nobody_here no body');

	await app.restart();
	await app.twitch.say(viewer, '!getmeaning nobody_here');

	expect(app.fakes.twitchChat.sent.at(-1)).toBe("@Bob nobody_here means 'no body' dnkNoted");
});

test('the Meaning a Generation starts with is stored on it and used by every later Attempt, whatever happens to the Meaning', async () => {
	const app = await bootApp({ imagesPerMinute: 1 });
	app.fakes.twitchUsers.add(alice);
	await app.twitch.say(BROADCASTER, '!setmeaning alice a girl in Wonderland');
	app.fakes.imageModel.failNext();
	await app.twitch.say(BROADCASTER, '!aisweatling alice');
	await app.idle();

	await app.twitch.say(BROADCASTER, '!setmeaning alice a lice');
	await app.fakes.clock.advance(60_000);
	await app.idle();

	const [first, retry] = app.fakes.textModel.requests;
	expect(first!.input).toContain('a girl in Wonderland');
	expect(retry!.input).toContain('a girl in Wonderland');
	expect(retry!.input).not.toContain('a lice');
	expect(await app.db.selectFrom('generations').select('meaning').execute()).toEqual([
		{ meaning: 'a girl in Wonderland' },
	]);
});

test('a Generation resumed after a restart keeps the Meaning it started with', async () => {
	const app = await bootApp({ imagesPerMinute: 1 });
	await app.twitch.say(BROADCASTER, '!setmeaning nobody_here nothing at all');
	await app.twitch.say(BROADCASTER, '!aisweatling first');
	await app.twitch.say(BROADCASTER, '!aisweatling nobody_here');
	await app.idle();
	await app.twitch.say(BROADCASTER, '!delmeaning nobody_here');

	await app.restart();
	await app.idle();

	expect(app.fakes.textModel.requests[1]!.input).toContain('nothing at all');
});

test('two !setmeaning for the same name at once both succeed and both get a reply', async () => {
	const app = await bootApp();
	app.fakes.twitchUsers.add(alice);
	await app.twitch.say(BROADCASTER, '!setmeaning alice before she was an account');
	const names = ['alice', 'nobody_one', 'nobody_two', 'nobody_three'];
	app.fakes.twitchChat.sent.length = 0;

	await Promise.all(
		names.flatMap((name) => [
			app.twitch.say(BROADCASTER, `!setmeaning ${name} one`),
			app.twitch.say(BROADCASTER, `!setmeaning ${name} two`),
		]),
	);

	expect(app.fakes.twitchChat.sent).toHaveLength(8);
	const rows = await meaningRows(app);
	expect(rows.map((row) => row.twitch_user_id ?? row.name).sort()).toEqual([
		alice.id,
		'nobody_one',
		'nobody_three',
		'nobody_two',
	]);
	for (const row of rows) expect(['one', 'two']).toContain(row.meaning);
});
