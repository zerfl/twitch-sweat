import { expect, test } from 'vitest';
import { bootApp, type TestApp } from './harness/boot.ts';
import { BROADCASTER } from './harness/twitch.ts';

const viewer = { id: '2001', login: 'cheese_wizard', displayName: 'Cheese_Wizard' };

/** Makes one Sweatling per name, in order, and returns their Generation IDs. */
async function makeSweatlings(app: TestApp, ...names: string[]): Promise<number[]> {
	for (const name of names) {
		await app.twitch.say(BROADCASTER, `!aisweatling ${name}`);
		await app.idle();
	}
	const rows = await app.db.selectFrom('generations').select('id').orderBy('id').execute();
	return rows.slice(-names.length).map((row) => row.id);
}

const json = async (res: Response) => (await res.json()) as any;

test('a single Sweatling is served by its ID', async () => {
	const app = await bootApp();
	app.fakes.twitchUsers.add(viewer);
	app.fakes.clock.set(new Date('2026-03-04T05:06:07.000Z'));
	const [id] = await makeSweatlings(app, 'cheese_wizard pixel');

	const res = await app.get(`/sweatlings/${id}`);

	expect(res.status).toBe(200);
	expect(await res.json()).toEqual({
		id,
		deliverySeq: 1,
		imageUrl: 'https://images.test/img-1.png',
		subjectName: 'cheese_wizard',
		recipient: { id: '2001', login: 'cheese_wizard', displayName: 'Cheese_Wizard' },
		triggerKind: 'manual',
		theme: null,
		style: 'pixel',
		completedAt: '2026-03-04T05:06:07.000Z',
	});
});

test('a failed or pending Generation is not served as a Sweatling', async () => {
	const app = await bootApp({ maxAttempts: 1 });
	app.fakes.imageModel.failNext();
	const [failed] = await makeSweatlings(app, 'Bob');
	const hold = app.fakes.imageModel.holdNext();
	await app.twitch.say(BROADCASTER, '!aisweatling Carol');
	const pending = failed! + 1;

	expect((await app.get(`/sweatlings/${failed}`)).status).toBe(404);
	expect((await app.get(`/sweatlings/${pending}`)).status).toBe(404);

	hold.release();
	await app.idle();
	expect((await app.get(`/sweatlings/${pending}`)).status).toBe(200);
});

test('an unknown Sweatling ID is not found and a malformed one is rejected', async () => {
	const app = await bootApp();

	const missing = await app.get('/sweatlings/999');
	expect(missing.status).toBe(404);
	expect(await missing.json()).toEqual({ error: 'not_found' });

	const malformed = await app.get('/sweatlings/abc');
	expect(malformed.status).toBe(400);
	expect((await json(malformed)).error).toBe('bad_request');
});

test('recent Sweatlings are listed newest first and paged by cursor', async () => {
	const app = await bootApp({ maxAttempts: 1 });
	app.fakes.imageModel.failNext();
	await makeSweatlings(app, 'Failed');
	const [a, b, c] = await makeSweatlings(app, 'Anna', 'Bert', 'Cleo');

	const first = await json(await app.get('/sweatlings?limit=2'));
	expect(first.sweatlings.map((s: any) => s.id)).toEqual([c, b]);
	expect(first.sweatlings[0]).toMatchObject({ subjectName: 'Cleo', recipient: null, triggerKind: 'manual' });
	expect(first.nextCursor).toBe(first.sweatlings[1].deliverySeq);

	const second = await json(await app.get(`/sweatlings?limit=2&before=${first.nextCursor}`));
	expect(second.sweatlings.map((s: any) => s.id)).toEqual([a]);
	expect(second.nextCursor).toBeNull();

	const all = await json(await app.get('/sweatlings'));
	expect(all.sweatlings.map((s: any) => s.id)).toEqual([c, b, a]);
	expect(all.nextCursor).toBeNull();
});

test('recent Sweatlings follow the order of success, not of creation', async () => {
	const app = await bootApp();
	const hold = app.fakes.imageModel.holdNext();
	await app.twitch.say(BROADCASTER, '!aisweatling Slow');
	await app.twitch.say(BROADCASTER, '!aisweatling Fast');
	await expect.poll(async () => (await json(await app.get('/sweatlings'))).sweatlings.length).toBe(1);
	hold.release();
	await app.idle();

	const { sweatlings } = await json(await app.get('/sweatlings'));

	expect(sweatlings.map((s: any) => s.subjectName)).toEqual(['Slow', 'Fast']);
});

test("a person's Sweatlings are listed by user ID or login, newest first", async () => {
	const app = await bootApp();
	app.fakes.twitchUsers.add(viewer);
	const [first, , second] = await makeSweatlings(app, 'cheese_wizard', 'Someone_Else', '@Cheese_Wizard');

	const byId = await json(await app.get('/users/2001/sweatlings'));
	const byLogin = await json(await app.get('/users/Cheese_Wizard/sweatlings'));

	expect(byId.sweatlings.map((s: any) => s.id)).toEqual([second, first]);
	expect(byId.sweatlings[0].recipient).toEqual(viewer);
	expect(byId.nextCursor).toBeNull();
	expect(byLogin).toEqual(byId);

	const paged = await json(await app.get('/users/2001/sweatlings?limit=1'));
	expect(paged.sweatlings.map((s: any) => s.id)).toEqual([second]);
	const rest = await json(await app.get(`/users/2001/sweatlings?limit=1&before=${paged.nextCursor}`));
	expect(rest.sweatlings.map((s: any) => s.id)).toEqual([first]);
});

test("a person's Sweatlings follow them through a rename", async () => {
	const app = await bootApp();
	app.fakes.twitchUsers.add(viewer);
	const [id] = await makeSweatlings(app, 'cheese_wizard');
	await app.twitch.say({ ...viewer, login: 'brie_baron', displayName: 'Brie_Baron' }, 'hello');

	const renamed = await json(await app.get('/users/brie_baron/sweatlings'));
	const old = await json(await app.get('/users/cheese_wizard/sweatlings'));

	expect(renamed.sweatlings.map((s: any) => s.id)).toEqual([id]);
	expect(renamed.sweatlings[0].recipient).toEqual({ id: '2001', login: 'brie_baron', displayName: 'Brie_Baron' });
	expect(old.sweatlings).toEqual([]);
});

test('Sweatlings for a name that is not a Twitch account are listed under that name', async () => {
	const app = await bootApp();
	const [id] = await makeSweatlings(app, 'Großmeister', 'Other');

	const res = await app.get(`/users/${encodeURIComponent('großmeister')}/sweatlings`);

	expect(res.status).toBe(200);
	expect((await json(res)).sweatlings.map((s: any) => s.id)).toEqual([id]);
});

test('a person nobody has heard of has no Sweatlings', async () => {
	const app = await bootApp();
	await makeSweatlings(app, 'Anna');

	const res = await app.get('/users/nobody/sweatlings');

	expect(res.status).toBe(200);
	expect(await res.json()).toEqual({ sweatlings: [], nextCursor: null });
});

test('a website on another origin may read the API', async () => {
	const app = await bootApp();

	const res = await fetch(`${app.url}/sweatlings`, { headers: { origin: 'https://www.curvyspiderwife.com' } });
	expect(res.headers.get('access-control-allow-origin')).toBe('*');

	const preflight = await fetch(`${app.url}/sweatlings`, {
		method: 'OPTIONS',
		headers: { origin: 'https://www.curvyspiderwife.com', 'access-control-request-method': 'GET' },
	});
	expect(preflight.status).toBe(204);
	expect(preflight.headers.get('access-control-allow-origin')).toBe('*');
	expect(preflight.headers.get('access-control-allow-methods')).toContain('GET');
});

test('the API is read-only', async () => {
	const app = await bootApp();
	const [id] = await makeSweatlings(app, 'Anna');

	for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) {
		const res = await fetch(`${app.url}/sweatlings/${id}`, { method });
		expect(res.status, method).toBe(405);
		expect(res.headers.get('allow'), method).toBe('GET, HEAD, OPTIONS');
	}
	expect((await app.get(`/sweatlings/${id}`)).status).toBe(200);
});

test('malformed paging parameters are rejected', async () => {
	const app = await bootApp();

	for (const query of ['limit=0', 'limit=101', 'limit=x', 'before=x', 'before=1.5', 'before=--1']) {
		expect((await app.get(`/sweatlings?${query}`)).status, query).toBe(400);
	}
});
