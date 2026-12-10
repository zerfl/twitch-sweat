import { sql } from 'kysely';
import { expect, test } from 'vitest';
import { runImport, type ImportInput, type OldData } from '../src/core/import/import.ts';
import { bootApp, type TestApp } from './harness/boot.ts';
import { createFakeImageListing, createFakeTwitchDirectory, type ListedImage } from './harness/import.ts';
import { BROADCASTER } from './harness/twitch.ts';

const viewer = { id: '2001', login: 'cheese_wizard', displayName: 'Cheese_Wizard' };
const gifter = { id: '3001', login: 'big_spender', displayName: 'Big_Spender' };
const helper = { id: '4001', login: 'helpful_mod', displayName: 'Helpful_Mod' };

const image = (id: string, uploaded: string, meta: Record<string, unknown> = {}): ListedImage => ({
	id,
	uploaded,
	meta: { source: 'twitch', channel: 'thebroadcaster', target: 'Cheese_Wizard', trigger: 'subscribing', ...meta },
});

interface Given {
	images?: ListedImage[];
	oldData?: Partial<OldData>;
	admins?: string[];
	dryRun?: boolean;
	broadcasterLogin?: string | null;
}

/** Runs the import against the app's database, with the app's Twitch accounts as the ones that exist. */
async function importInto(app: TestApp, given: Given = {}) {
	const directory = createFakeTwitchDirectory(app.fakes.twitchUsers);
	const input: ImportInput = {
		broadcasterId: BROADCASTER.id,
		broadcasterLogin: given.broadcasterLogin ?? null,
		oldData: { optOuts: [], meanings: {}, bannedGifters: {}, themes: {}, ...given.oldData },
		adminLogins: given.admins ?? [],
		dryRun: given.dryRun ?? false,
	};
	const summary = await runImport(
		{ db: app.db, clock: app.fakes.clock, images: createFakeImageListing(...(given.images ?? [])), twitch: directory },
		input,
	);
	return { summary, directory };
}

async function bootWithBroadcaster() {
	const app = await bootApp();
	app.fakes.twitchUsers.add(BROADCASTER);
	return app;
}

const json = async (res: Response) => (await res.json()) as any;
const sweatlings = async (app: TestApp, path = '/sweatlings') => (await json(await app.get(path))).sweatlings;
const generations = (app: TestApp) => app.db.selectFrom('generations').selectAll().orderBy('id').execute();

/** Everything the database holds, to compare before and after. */
async function contents(app: TestApp) {
	const tables = [
		'users',
		'generations',
		'attempts',
		'opt_outs',
		'banned_gifters',
		'meanings',
		'bot_admins',
		'settings',
	] as const;
	const rows: Record<string, unknown> = {};
	for (const table of tables) rows[table] = await app.db.selectFrom(table).selectAll().execute();
	const sequence = await sql`select last_value, is_called from generation_delivery_seq`.execute(app.db);
	return { rows, sequence: sequence.rows };
}

const oldData: OldData = {
	optOuts: ['cheese_wizard', 'Gone_Viewer'],
	meanings: { cheese_wizard: 'a wizard made of cheese', 'not a login!': 'nonsense', gone_viewer: 'left long ago' },
	bannedGifters: { thebroadcaster: ['big_spender', 'gone_gifter'], someone_else: ['helpful_mod'] },
	themes: { thebroadcaster: 'pirates', someone_else: 'space' },
};

const everything = (): Given => ({
	images: [
		image('old-2', '2025-03-01T10:00:00.000Z', { target: 'made up name' }),
		image('old-1', '2025-02-01T10:00:00.000Z'),
		image('old-test', '2025-01-01T10:00:00.000Z', { trigger: 'test' }),
	],
	oldData,
	admins: ['Helpful_Mod', 'gone_admin', 'thebroadcaster'],
});

async function bootWithEveryone() {
	const app = await bootWithBroadcaster();
	app.fakes.twitchUsers.add(viewer, gifter, helper);
	return app;
}

test('the summary counts what was imported, what was already there and which names are no accounts', async () => {
	const app = await bootWithEveryone();

	const { summary } = await importInto(app, everything());

	expect(summary).toEqual({
		dryRun: false,
		broadcasterLogin: 'thebroadcaster',
		images: {
			listed: 3,
			imported: 2,
			alreadyImported: 0,
			skippedTest: 1,
			skippedOtherChannel: 0,
			skippedNoName: 0,
			nameOnly: 1,
		},
		optOuts: { added: 2, alreadyPresent: 0, nameOnly: ['gone_viewer'] },
		bannedGifters: { added: 2, alreadyPresent: 0, nameOnly: ['gone_gifter'] },
		meanings: { added: 3, alreadyPresent: 0, nameOnly: ['not a login!', 'gone_viewer'] },
		admins: { added: 1, alreadyPresent: 1, unresolved: ['gone_admin'] },
		theme: 'set',
	});
});

test('running the import a second time changes nothing', async () => {
	const app = await bootWithEveryone();
	await importInto(app, everything());
	const before = await contents(app);
	await app.fakes.clock.advance(60_000);

	const { summary } = await importInto(app, everything());

	expect(await contents(app)).toEqual(before);
	expect(summary).toMatchObject({
		images: { imported: 0, alreadyImported: 2, nameOnly: 0 },
		optOuts: { added: 0, alreadyPresent: 2, nameOnly: [] },
		bannedGifters: { added: 0, alreadyPresent: 2, nameOnly: [] },
		meanings: { added: 0, alreadyPresent: 3, nameOnly: [] },
		admins: { added: 0, alreadyPresent: 2, unresolved: ['gone_admin'] },
		theme: 'unchanged',
	});
});

test('a dry run reports what a real run would do and writes nothing', async () => {
	const app = await bootWithEveryone();
	const before = await contents(app);

	const dry = await importInto(app, { ...everything(), dryRun: true });

	expect(await contents(app)).toEqual(before);
	const real = await importInto(app, everything());
	expect(dry.summary).toEqual({ ...real.summary, dryRun: true });
	expect(real.summary.images.imported).toBe(2);
});

const sub = (chatter: typeof viewer) => ({ type: 'sub', chatter, tier: '1000', months: 1 }) as const;

test('an imported Opt-out follows the account through a rename', async () => {
	const app = await bootWithEveryone();
	await importInto(app, { oldData: { optOuts: ['Cheese_Wizard'] } });

	await app.twitch.notice(sub({ ...viewer, login: 'curd_sorcerer', displayName: 'Curd_Sorcerer' }));
	await app.idle();

	expect(await generations(app)).toEqual([]);
});

test('an imported Opt-out whose name is no longer an account still blocks that name', async () => {
	const app = await bootWithEveryone();
	await importInto(app, { oldData: { optOuts: ['gone_viewer'] } });

	await app.twitch.notice(sub({ id: '9001', login: 'gone_viewer', displayName: 'Gone_Viewer' }));
	await app.twitch.notice(sub(gifter));
	await app.idle();

	expect(await generations(app)).toMatchObject([{ recipient_user_id: gifter.id }]);
});

test('only this Broadcaster’s Banned Gifters are imported', async () => {
	const app = await bootWithEveryone();
	await importInto(app, { oldData });
	const gift = (from: typeof viewer, to: typeof viewer) =>
		({ type: 'sub_gift', chatter: from, tier: '1000', recipient: to, communityGiftId: null }) as const;
	const stranger = { id: '9002', login: 'new_viewer', displayName: 'New_Viewer' };

	await app.twitch.notice(gift(gifter, stranger));
	await app.twitch.notice(gift({ id: '9003', login: 'gone_gifter', displayName: 'Gone_Gifter' }, stranger));
	await app.idle();
	expect(await generations(app)).toEqual([]);

	await app.twitch.notice(gift(helper, stranger));
	await app.idle();
	expect(await generations(app)).toHaveLength(1);
});

test('imported Meanings are found by account and, for names that are none, by name', async () => {
	const app = await bootWithEveryone();
	await importInto(app, { oldData });
	app.fakes.twitchUsers.known = [{ ...viewer, login: 'curd_sorcerer' }];

	await app.twitch.say(BROADCASTER, '!getmeaning curd_sorcerer');
	await app.twitch.say(BROADCASTER, '!getmeaning Gone_Viewer');

	expect(app.fakes.twitchChat.sent).toEqual([
		"@thebroadcaster curd_sorcerer means 'a wizard made of cheese' dnkNoted",
		"@thebroadcaster Gone_Viewer means 'left long ago' dnkNoted",
	]);
});

test('a Meaning already set in the new bot is not replaced by the old one', async () => {
	const app = await bootWithEveryone();
	await app.twitch.say(BROADCASTER, '!setmeaning cheese_wizard a newer meaning');

	const { summary } = await importInto(app, { oldData });
	await app.twitch.say(BROADCASTER, '!getmeaning cheese_wizard');

	expect(app.fakes.twitchChat.sent.at(-1)).toBe("@thebroadcaster cheese_wizard means 'a newer meaning' dnkNoted");
	expect(summary.meanings).toMatchObject({ added: 2, alreadyPresent: 1 });
});

test('this Broadcaster’s Theme is imported, unless one is already set', async () => {
	const fresh = await bootWithEveryone();
	await importInto(fresh, { oldData });
	await fresh.twitch.say(BROADCASTER, '!gettheme');
	expect(fresh.fakes.twitchChat.sent.at(-1)).toContain('pirates');

	const themed = await bootWithEveryone();
	await themed.twitch.say(BROADCASTER, '!settheme dinosaurs');
	const { summary } = await importInto(themed, { oldData });
	await themed.twitch.say(BROADCASTER, '!gettheme');
	expect(themed.fakes.twitchChat.sent.at(-1)).toContain('dinosaurs');
	expect(summary.theme).toBe('kept_existing');
});

test('the admin names given become Bot Admins when they are accounts', async () => {
	const app = await bootWithEveryone();
	await importInto(app, { admins: ['@Helpful_Mod', 'gone_admin'] });

	await app.twitch.say(helper, '!uguu');
	await app.twitch.say({ id: '9004', login: 'gone_admin', displayName: 'Gone_Admin' }, '!uguu');

	expect(app.fakes.twitchChat.sent).toEqual(['!uguu']);
});

test('names are looked up at most 100 at a time, each once, and never when malformed', async () => {
	const app = await bootWithEveryone();
	const names = Array.from({ length: 250 }, (_, i) => `viewer_${i}`);

	const { summary, directory } = await importInto(app, {
		images: names.map((name, i) => image(`old-${i}`, '2025-02-01T10:00:00.000Z', { target: name })),
		oldData: { optOuts: [...names, 'cheese_wizard', 'not a login!', 'Cheese_Wizard'] },
	});

	expect(directory.batches.map((batch) => batch.length)).toEqual([100, 100, 51]);
	expect(new Set(directory.batches.flat()).size).toBe(251);
	expect(summary.optOuts.added).toBe(252);
	expect(summary.optOuts.nameOnly).toHaveLength(251);
	expect(summary.optOuts.nameOnly).toContain('not a login!');
});

test('the old bot’s images for this Broadcaster become Sweatlings, oldest upload first', async () => {
	const app = await bootWithBroadcaster();
	app.fakes.twitchUsers.add(viewer);

	const { summary } = await importInto(app, {
		images: [
			image('img-new', '2025-06-01T10:00:00.000Z', {
				target: 'Großmeister',
				trigger: 'custom',
				theme: 'pirates',
				style: 'pixel',
			}),
			image('img-test', '2025-05-01T10:00:00.000Z', { trigger: 'test' }),
			image('img-other', '2025-04-01T10:00:00.000Z', { channel: 'someone_else' }),
			{ id: 'img-bare', uploaded: '2025-03-01T10:00:00.000Z' },
			image('img-old', '2025-02-01T10:00:00.123Z', { theme: '', style: null }),
		],
	});

	expect(await sweatlings(app)).toEqual([
		{
			id: expect.any(Number),
			deliverySeq: 0,
			imageUrl: 'https://images.test/img-new.png',
			subjectName: 'Großmeister',
			recipient: null,
			triggerKind: 'manual',
			theme: 'pirates',
			style: 'pixel',
			completedAt: '2025-06-01T10:00:00.000Z',
		},
		{
			id: expect.any(Number),
			deliverySeq: -1,
			imageUrl: 'https://images.test/img-old.png',
			subjectName: 'Cheese_Wizard',
			recipient: { id: '2001', login: 'cheese_wizard', displayName: 'Cheese_Wizard' },
			triggerKind: 'subscribing',
			theme: null,
			style: null,
			completedAt: '2025-02-01T10:00:00.123Z',
		},
	]);
	expect(await generations(app)).toMatchObject([
		{ source: 'import', status: 'succeeded', created_at: new Date('2025-02-01T10:00:00.123Z') },
		{ source: 'import', status: 'succeeded', created_at: new Date('2025-06-01T10:00:00.000Z') },
	]);
	expect(await app.db.selectFrom('attempts').selectAll().execute()).toEqual([]);
	expect(summary.images).toEqual({
		listed: 5,
		imported: 2,
		alreadyImported: 0,
		skippedTest: 1,
		skippedOtherChannel: 2,
		skippedNoName: 0,
		nameOnly: 1,
	});
});

test('imported Sweatlings are found under the person, and are not replayed over the WebSocket', async () => {
	const app = await bootWithBroadcaster();
	app.fakes.twitchUsers.add(viewer);
	await importInto(app, {
		images: [
			image('img-1', '2025-02-01T10:00:00.000Z'),
			image('img-2', '2025-03-01T10:00:00.000Z', { target: 'made up name' }),
		],
	});

	expect((await sweatlings(app, '/users/2001/sweatlings')).map((s: any) => s.imageUrl)).toEqual([
		'https://images.test/img-1.png',
	]);
	const client = await app.ws({ after: 0 });
	expect(client.messages).toEqual([{ type: 'live', seq: 0 }]);
});

test('a Sweatling made after the import comes after every imported one', async () => {
	const app = await bootWithBroadcaster();
	await importInto(app, {
		images: [image('old-2', '2025-03-01T10:00:00.000Z'), image('old-1', '2025-02-01T10:00:00.000Z')],
	});

	await app.twitch.say(BROADCASTER, '!aisweatling someone');
	await app.idle();

	expect((await sweatlings(app)).map((s: any) => s.deliverySeq)).toEqual([1, 0, -1]);
});

test('the Broadcaster’s login can be given, for images made under an earlier name', async () => {
	const app = await bootWithBroadcaster();

	const { summary } = await importInto(app, {
		broadcasterLogin: 'OldName',
		images: [
			image('img-1', '2025-02-01T10:00:00.000Z', { channel: 'oldname' }),
			image('img-2', '2025-03-01T10:00:00.000Z'),
		],
	});

	expect((await sweatlings(app)).map((s: any) => s.imageUrl)).toEqual(['https://images.test/img-1.png']);
	expect(summary.broadcasterLogin).toBe('oldname');
});

test('without a login given, a Broadcaster ID that is no Twitch account stops the import', async () => {
	const app = await bootApp();

	await expect(importInto(app, { images: [image('img-1', '2025-02-01T10:00:00.000Z')] })).rejects.toThrow(
		/TWITCH_BROADCASTER_ID/,
	);
	expect(await generations(app)).toEqual([]);
});

const imageUrls = async (app: TestApp, path = '/sweatlings') =>
	(await sweatlings(app, path)).map((s: any) => s.imageUrl);

test('an import run after the bot has made Sweatlings lists them as older and never reaches WebSocket clients', async () => {
	const app = await bootWithBroadcaster();
	await app.twitch.say(BROADCASTER, '!aisweatling someone');
	await app.idle();
	const client = await app.ws();

	await importInto(app, {
		images: [image('old-2', '2025-03-01T10:00:00.000Z'), image('old-1', '2025-02-01T10:00:00.000Z')],
	});
	await app.twitch.say(BROADCASTER, '!aisweatling another');
	await app.idle();
	await client.sync();

	expect(await imageUrls(app)).toEqual([
		'https://images.test/img-2.png',
		'https://images.test/img-1.png',
		'https://images.test/old-2.png',
		'https://images.test/old-1.png',
	]);
	expect(client.seqs()).toEqual([2]);
	expect((await app.ws({ after: 0 })).seqs()).toEqual([1, 2]);
});

test('a later import of more old images keeps every imported Sweatling in upload order', async () => {
	const app = await bootWithBroadcaster();
	const first = [image('old-2', '2025-03-01T10:00:00.000Z'), image('old-4', '2025-05-01T10:00:00.000Z')];
	await importInto(app, { images: first });
	await app.twitch.say(BROADCASTER, '!aisweatling someone');
	await app.idle();

	await importInto(app, {
		images: [...first, image('old-3', '2025-04-01T10:00:00.000Z'), image('old-1', '2025-02-01T10:00:00.000Z')],
	});

	expect(await imageUrls(app)).toEqual([
		'https://images.test/img-1.png',
		'https://images.test/old-4.png',
		'https://images.test/old-3.png',
		'https://images.test/old-2.png',
		'https://images.test/old-1.png',
	]);
});

test('paging by cursor runs from the bot’s own Sweatlings on into the imported ones', async () => {
	const app = await bootWithBroadcaster();
	await importInto(app, {
		images: [
			image('old-1', '2025-02-01T10:00:00.000Z'),
			image('old-2', '2025-03-01T10:00:00.000Z'),
			image('old-3', '2025-04-01T10:00:00.000Z'),
		],
	});
	await app.twitch.say(BROADCASTER, '!aisweatling someone');
	await app.idle();

	const seen: string[] = [];
	let path = '/sweatlings?limit=1';
	for (;;) {
		const page = await json(await app.get(path));
		seen.push(...page.sweatlings.map((s: any) => s.imageUrl.replace('https://images.test/', '')));
		if (page.nextCursor === null) break;
		path = `/sweatlings?limit=1&before=${page.nextCursor}`;
	}

	expect(seen).toEqual(['img-1.png', 'old-3.png', 'old-2.png', 'old-1.png']);
});

test('an import the size of the real one goes in, for thousands of accounts', async () => {
	const app = await bootWithBroadcaster();
	const count = 20_000;
	const images: ListedImage[] = [];
	for (let i = 0; i < count; i++) {
		const login = `viewer_${i}`;
		app.fakes.twitchUsers.add({ id: String(100_000 + i), login, displayName: login });
		images.push(image(`img-${i}`, new Date(Date.UTC(2024, 0, 1) + i * 60_000).toISOString(), { target: login }));
	}

	const { summary } = await importInto(app, { images, oldData: { optOuts: images.map((_, i) => `viewer_${i}`) } });

	expect(summary.images.imported).toBe(count);
	const stored = await app.db
		.selectFrom('generations')
		.select((eb) => [eb.fn.countAll<number>().as('n'), eb.fn.count<number>('recipient_user_id').as('withAccount')])
		.executeTakeFirstOrThrow();
	expect(stored).toEqual({ n: count, withAccount: count });
	const optOuts = await app.db
		.selectFrom('opt_outs')
		.select((eb) => eb.fn.countAll<string>().as('n'))
		.executeTakeFirstOrThrow();
	expect(optOuts.n).toBe(count);
}, 120_000);
