import { expect, test } from 'vitest';
import { bootApp, type TestApp } from './harness/boot.ts';
import { OPERATOR_DISCORD_ID } from './harness/discord.ts';
import { BROADCASTER } from './harness/twitch.ts';

// The catalogue the old bot ended with, written out so the test does not read the code's own list.
const CATALOGUE = [
	'acrylic',
	'anime80s',
	'anime90s',
	'art_deco',
	'art_nouveau',
	'byzantine',
	'charcoal',
	'expressionism',
	'fauvism',
	'flat',
	'fresco',
	'glitch',
	'gouache',
	'neon',
	'oil',
	'pastel_illustration',
	'pixel',
	'popart',
	'risograph',
	'romanticism',
	'sketch',
	'tvad90s',
	'ukiyoe',
	'vaporwave',
	'vinyl',
	'watercolor',
];

const subscriber = (n: number) => ({ id: `${2000 + n}`, login: `viewer${n}`, displayName: `Viewer${n}` });

async function say(app: TestApp, text: string) {
	await app.twitch.say(BROADCASTER, text);
	return app.fakes.twitchChat.sent.at(-1);
}

/** Over Discord, which unlike Twitch chat does not hold replies back to stay under a rate limit. */
async function retireAllBut(app: TestApp, ...kept: string[]) {
	for (const keyword of CATALOGUE.filter((keyword) => !kept.includes(keyword))) {
		await app.discord.dm(OPERATOR_DISCORD_ID, `!airetirestyle ${keyword}`);
	}
}

const stylesOfGenerations = async (app: TestApp) =>
	(await app.db.selectFrom('generations').select('style').orderBy('id').execute()).map((row) => row.style);

test('!aistyles lists the Styles new Sweatlings can get', async () => {
	const app = await bootApp();

	expect(await say(app, '!aistyles')).toBe(`@thebroadcaster Styles in use: ${CATALOGUE.join(', ')}`);
});

test('a Retired Style is no longer listed and is told as retired', async () => {
	const app = await bootApp();

	expect(await say(app, '!airetirestyle Pixel')).toBe('@thebroadcaster Style pixel is retired.');

	expect(await say(app, '!aistyles')).toBe(
		`@thebroadcaster Styles in use: ${CATALOGUE.filter((keyword) => keyword !== 'pixel').join(', ')}`,
	);
});

test('no new Generation is given a Retired Style at random', async () => {
	const app = await bootApp();
	await retireAllBut(app, 'oil', 'neon');
	await say(app, '!airetirestyle neon');

	for (const n of [1, 2, 3, 4, 5, 6]) {
		await app.twitch.notice({ type: 'sub', chatter: subscriber(n), tier: '1000', months: 1 });
	}
	await app.idle();

	expect(await stylesOfGenerations(app)).toEqual(['oil', 'oil', 'oil', 'oil', 'oil', 'oil']);
});

test('a Manual Generation that names a Retired Style gets one that is in use', async () => {
	const app = await bootApp();
	await retireAllBut(app, 'oil', 'pixel');
	await say(app, '!airetirestyle pixel');

	await app.twitch.say(BROADCASTER, '!aisweatling Bob pixel');
	await app.idle();

	expect(await stylesOfGenerations(app)).toEqual(['oil']);
	expect(app.fakes.textModel.requests[0]!.instructions).toContain('oil painting');
});

test('the last Style in use cannot be retired', async () => {
	const app = await bootApp();
	await retireAllBut(app, 'oil');

	expect(await say(app, '!airetirestyle oil')).toBe(
		'@thebroadcaster Style oil is the last one in use and cannot be retired.',
	);
	expect(await say(app, '!aistyles')).toBe('@thebroadcaster Styles in use: oil');
});

test('a Retired Style can be brought back and named again', async () => {
	const app = await bootApp();
	await say(app, '!airetirestyle pixel');

	expect(await say(app, '!aiunretirestyle pixel')).toBe('@thebroadcaster Style pixel is in use again.');
	await app.twitch.say(BROADCASTER, '!aisweatling Bob pixel');
	await app.idle();

	expect(await stylesOfGenerations(app)).toEqual(['pixel']);
});

test('retiring and bringing back say when there is nothing to do or no such Style', async () => {
	const app = await bootApp();

	expect(await say(app, '!airetirestyle nosuchstyle')).toBe('@thebroadcaster There is no Style nosuchstyle.');
	expect(await say(app, '!aiunretirestyle nosuchstyle')).toBe('@thebroadcaster There is no Style nosuchstyle.');
	expect(await say(app, '!aiunretirestyle pixel')).toBe('@thebroadcaster Style pixel is not retired.');
	await say(app, '!airetirestyle pixel');
	expect(await say(app, '!airetirestyle pixel')).toBe('@thebroadcaster Style pixel is already retired.');
	expect(await say(app, '!airetirestyle')).toBe('@thebroadcaster Usage: !airetirestyle <style>');
	expect(await say(app, '!aiunretirestyle')).toBe('@thebroadcaster Usage: !aiunretirestyle <style>');
});

test('a Style the old bot dropped is there as a Retired Style with its old wording', async () => {
	const app = await bootApp();

	expect(await say(app, '!aiunretirestyle takahashi')).toBe('@thebroadcaster Style takahashi is in use again.');
	await app.twitch.say(BROADCASTER, '!aisweatling Bob takahashi');
	await app.idle();

	expect(app.fakes.textModel.requests[0]!.instructions).toContain(
		'evoking the playful and dynamic style of 1980s anime',
	);
});

test('a Style without any wording cannot be brought back', async () => {
	const app = await bootApp();
	await app.db
		.insertInto('styles')
		.values({ keyword: 'cavepainting', retired_at: new Date(), created_at: new Date() })
		.execute();

	expect(await say(app, '!aiunretirestyle cavepainting')).toBe(
		'@thebroadcaster Style cavepainting has no wording and cannot be brought back.',
	);
});

test('a Generation under way finishes in its Style when that Style is retired meanwhile', async () => {
	const app = await bootApp({ imagesPerMinute: 1 });
	await app.twitch.say(BROADCASTER, '!aisweatling first oil');
	await app.twitch.say(BROADCASTER, '!aisweatling second pixel');
	await app.idle();
	await say(app, '!airetirestyle pixel');

	await app.fakes.clock.advance(60_000);
	await app.idle();

	expect(await stylesOfGenerations(app)).toEqual(['oil', 'pixel']);
	expect(app.fakes.textModel.requests[1]!.instructions).toContain('16-bit pixel art style');
});

test('a Generation resumed after a restart keeps its Style even though it was retired', async () => {
	const app = await bootApp({ imagesPerMinute: 1 });
	await app.twitch.say(BROADCASTER, '!aisweatling first oil');
	await app.twitch.say(BROADCASTER, '!aisweatling second pixel');
	await app.idle();
	await say(app, '!airetirestyle pixel');

	await app.restart();
	await app.idle();

	expect(app.fakes.textModel.requests[1]!.instructions).toContain('16-bit pixel art style');
});

test('a new Revision is what new Generations use, and each Generation keeps the one it was made with', async () => {
	const app = await bootApp();
	await app.twitch.say(BROADCASTER, '!aisweatling Bob pixel');
	await app.idle();

	const second = await app.db
		.insertInto('style_revisions')
		.values({
			style_keyword: 'pixel',
			number: 2,
			name: 'chunky pixel art',
			description: 'Huge square pixels, four colors only.',
			created_at: new Date(),
		})
		.returning('id')
		.executeTakeFirstOrThrow();
	await app.twitch.say(BROADCASTER, '!aisweatling Carol pixel');
	await app.idle();

	expect(app.fakes.textModel.requests[1]!.instructions).toContain('Huge square pixels, four colors only.');
	expect(app.fakes.textModel.requests[1]!.instructions).not.toContain('evoking a retro');
	const revisions = await app.db
		.selectFrom('generations as g')
		.innerJoin('style_revisions as r', 'r.id', 'g.style_revision_id')
		.select(['g.subject_name', 'g.style', 'r.number', 'r.id'])
		.orderBy('g.id')
		.execute();
	expect(revisions).toEqual([
		{ subject_name: 'Bob', style: 'pixel', number: 1, id: expect.any(Number) },
		{ subject_name: 'Carol', style: 'pixel', number: 2, id: second.id },
	]);
});

test('the database refuses to change the wording of a Revision in place', async () => {
	const app = await bootApp();

	await expect(
		app.db.updateTable('style_revisions').set({ description: 'Something else.' }).where('number', '=', 1).execute(),
	).rejects.toThrow('a Style Revision is never changed');
});

test('the Operator retires, brings back and lists Styles over Discord', async () => {
	const app = await bootApp();

	await app.discord.dm(OPERATOR_DISCORD_ID, '!airetirestyle pixel');
	await app.discord.dm(OPERATOR_DISCORD_ID, '!aiunretirestyle pixel');
	await app.discord.dm(OPERATOR_DISCORD_ID, '!airetirestyle');
	expect(app.fakes.discord.dms.map((dm) => dm.text)).toEqual([
		'Style pixel is retired.',
		'Style pixel is in use again.',
		'Usage: !airetirestyle <style>',
	]);

	await retireAllBut(app, 'oil', 'neon');
	await app.discord.dm(OPERATOR_DISCORD_ID, '!aistyles');
	expect(app.fakes.discord.dms.at(-1)!.text).toBe('Styles in use: neon, oil');
});

test('only Bot Admins can retire a Style', async () => {
	const app = await bootApp();

	await app.twitch.say(subscriber(1), '!airetirestyle pixel');

	expect(app.fakes.twitchChat.sent).toEqual([]);
	expect(await say(app, '!aiunretirestyle pixel')).toBe('@thebroadcaster Style pixel is not retired.');
});
