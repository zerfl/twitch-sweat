import { expect, onTestFinished, test } from 'vitest';
import { createSweatlingClient, SweatlingApiError } from '../src/adapters/http/docs/sweatling-client.js';
import { bootApp, type TestApp } from './harness/boot.ts';
import { BROADCASTER } from './harness/twitch.ts';

const viewer = { id: '2001', login: 'cheese_wizard', displayName: 'Cheese_Wizard' };

async function sweatlingsFor(app: TestApp, ...names: string[]) {
	for (const name of names) {
		await app.twitch.say(BROADCASTER, `!aisweatling ${name}`);
		await app.idle();
	}
}

/** A client whose WebSocket connections the test can drop, and which stops following when the test ends. */
function clientFor(app: TestApp) {
	const sockets: WebSocket[] = [];
	class TrackedSocket extends WebSocket {
		constructor(url: string | URL) {
			super(url);
			sockets.push(this);
		}
	}
	const api = createSweatlingClient(app.url, { WebSocket: TrackedSocket });
	const names: string[] = [];
	const statuses: string[] = [];
	const follow = (after?: number | null) => {
		const following = api.follow({
			...(after === undefined ? {} : { after }),
			onSweatling: (sweatling) => void names.push(sweatling.subjectName),
			onStatus: (status) => void statuses.push(status),
			retryDelayMs: 10,
		});
		onTestFinished(() => following.stop());
		return following;
	};
	const live = () => expect.poll(() => statuses.at(-1)).toBe('live');
	const drop = () => sockets.at(-1)!.close();
	return { api, follow, names, statuses, live, drop, sockets };
}

test('reads Sweatlings, people and statistics over HTTP', async () => {
	const app = await bootApp();
	app.fakes.twitchUsers.add(viewer);
	await sweatlingsFor(app, 'cheese_wizard pixel', 'Großmeister', 'cheese_wizard');
	const { api } = clientFor(app);

	const page = await api.recent({ limit: 2 });
	expect(page.sweatlings.map((s) => s.subjectName)).toEqual(['cheese_wizard', 'Großmeister']);
	expect(page.nextCursor).toBe(2);
	expect((await api.recent({ limit: 2, before: page.nextCursor })).sweatlings.map((s) => s.deliverySeq)).toEqual([1]);

	const newest = page.sweatlings[0]!;
	expect(await api.byId(newest.id)).toEqual(newest);
	expect(await api.byId(999_999)).toBeNull();

	expect((await api.forUser('Cheese_Wizard')).sweatlings.map((s) => s.deliverySeq)).toEqual([3, 1]);
	// A period ends before now, and the fake clock has not moved since the Sweatlings were made.
	await app.fakes.clock.advance(1000);
	expect((await api.userStats('cheese_wizard')).received.total).toBe(2);
	expect(await api.userStats('nobody')).toBeNull();
	expect((await api.stats({ from: new Date('2020-01-01'), top: 1 })).generations.total).toBe(3);

	await expect(api.recent({ limit: 1000 })).rejects.toThrow(SweatlingApiError);
	await expect(api.recent({ limit: 1000 })).rejects.toMatchObject({ status: 400, body: { error: 'bad_request' } });
});

test('walks every page of a list', async () => {
	const app = await bootApp();
	app.fakes.twitchUsers.add(viewer);
	await sweatlingsFor(app, 'cheese_wizard', 'Other', 'cheese_wizard');
	const { api } = clientFor(app);

	const all = [];
	for await (const sweatling of api.all()) all.push(sweatling.deliverySeq);
	const theirs = [];
	for await (const sweatling of api.allForUser('cheese_wizard')) theirs.push(sweatling.deliverySeq);

	expect(all).toEqual([3, 2, 1]);
	expect(theirs).toEqual([3, 1]);
});

test('follow without a cursor delivers only what is made from then on', async () => {
	const app = await bootApp();
	await sweatlingsFor(app, 'Before');
	const { follow, names, live } = clientFor(app);

	const following = follow();
	await live();
	await sweatlingsFor(app, 'After');

	await expect.poll(() => names).toEqual(['After']);
	expect(following.cursor).toBe(2);
});

test('follow with a cursor first delivers what was made since', async () => {
	const app = await bootApp();
	await sweatlingsFor(app, 'One', 'Two', 'Three');
	const { follow, names } = clientFor(app);

	follow(1);

	await expect.poll(() => names).toEqual(['Two', 'Three']);
});

test('a cursor from an imported Sweatling follows from the first one this bot made', async () => {
	const app = await bootApp();
	await sweatlingsFor(app, 'One');
	const { follow, names } = clientFor(app);

	follow(-40);

	await expect.poll(() => names).toEqual(['One']);
});

test('follow reconnects after a dropped connection and misses nothing made meanwhile', async () => {
	const app = await bootApp();
	const { follow, names, statuses, live, drop, sockets } = clientFor(app);
	follow();
	await live();
	await sweatlingsFor(app, 'One');
	await expect.poll(() => names).toEqual(['One']);

	const dropped = sockets.at(-1)!;
	drop();
	await new Promise((resolve) => dropped.addEventListener('close', resolve));
	await sweatlingsFor(app, 'Two', 'Three');

	await expect.poll(() => names).toEqual(['One', 'Two', 'Three']);
	expect(statuses).toContain('reconnecting');
	expect(sockets.at(-1)!.url).toContain('/ws?after=');
});

test('follow fetches over HTTP what the WebSocket will not replay, then carries on live', async () => {
	const app = await bootApp({ replayLimit: 2 });
	await sweatlingsFor(app, 'One', 'Two', 'Three', 'Four', 'Five');
	const { follow, names, statuses, live } = clientFor(app);

	follow(1);
	await live();
	await sweatlingsFor(app, 'Six');

	await expect.poll(() => names).toEqual(['Two', 'Three', 'Four', 'Five', 'Six']);
	expect(statuses).toContain('catching_up');
});

test('follow continues from what the server has when it has less than the cursor', async () => {
	const app = await bootApp();
	await sweatlingsFor(app, 'One');
	const { follow, names, live } = clientFor(app);

	const following = follow(500);
	await live();
	expect(following.cursor).toBe(1);
	await sweatlingsFor(app, 'Two');

	await expect.poll(() => names).toEqual(['Two']);
});

test('a stopped follower delivers nothing more', async () => {
	const app = await bootApp();
	const { follow, names, statuses, live } = clientFor(app);
	const following = follow();
	await live();

	following.stop();
	await sweatlingsFor(app, 'One');
	await new Promise((resolve) => setTimeout(resolve, 100));

	expect(names).toEqual([]);
	expect(statuses.at(-1)).toBe('stopped');
});
