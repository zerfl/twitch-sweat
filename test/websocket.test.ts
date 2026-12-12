import { expect, test, vi } from 'vitest';
import { bootApp, type TestApp } from './harness/boot.ts';
import { BROADCASTER } from './harness/twitch.ts';

const viewer = { id: '2001', login: 'cheese_wizard', displayName: 'Cheese_Wizard' };

/** Makes one Sweatling per name, one after the other, so delivery sequence follows the order given. */
async function sweatlingsFor(app: TestApp, ...names: string[]) {
	for (const name of names) {
		await app.twitch.say(BROADCASTER, `!aisweatling ${name}`);
		await app.idle();
	}
}

test('a connected client is told about each Sweatling as it is made', async () => {
	const app = await bootApp();
	app.fakes.twitchUsers.add(viewer);
	const client = await app.ws();

	await sweatlingsFor(app, 'cheese_wizard pixel', 'Großmeister');
	await client.sync();

	const [first, second] = await app.db.selectFrom('generations').selectAll().orderBy('id').execute();
	expect(client.messages).toEqual([
		{ type: 'live', seq: 0 },
		{
			type: 'sweatling',
			seq: 1,
			sweatling: {
				id: first!.id,
				deliverySeq: 1,
				imageUrl: 'https://images.test/img-1.png',
				subjectName: 'cheese_wizard',
				recipient: { id: '2001', login: 'cheese_wizard', displayName: 'Cheese_Wizard' },
				triggerKind: 'manual',
				theme: null,
				style: 'pixel',
				completedAt: '2026-01-01T00:00:00.000Z',
			},
		},
		{
			type: 'sweatling',
			seq: 2,
			sweatling: expect.objectContaining({
				id: second!.id,
				subjectName: 'Großmeister',
				recipient: null,
				imageUrl: 'https://images.test/img-2.png',
			}),
		},
	]);
});

test('a failed Generation is not sent', async () => {
	const app = await bootApp({ maxAttempts: 1 });
	const client = await app.ws();
	app.fakes.imageModel.failNext();

	await sweatlingsFor(app, 'Unlucky', 'Lucky');
	await client.sync();

	expect(client.messages.slice(1)).toEqual([
		{ type: 'sweatling', seq: 1, sweatling: expect.objectContaining({ subjectName: 'Lucky' }) },
	]);
});

test('a client that gives the last sequence it saw is sent what it missed, in order, before live messages', async () => {
	const app = await bootApp();
	await sweatlingsFor(app, 'One', 'Two', 'Three');

	const client = await app.ws({ after: 1 });
	await sweatlingsFor(app, 'Four');
	await client.sync();

	expect(client.messages).toEqual([
		{ type: 'sweatling', seq: 2, sweatling: expect.objectContaining({ subjectName: 'Two' }) },
		{ type: 'sweatling', seq: 3, sweatling: expect.objectContaining({ subjectName: 'Three' }) },
		{ type: 'live', seq: 3 },
		{ type: 'sweatling', seq: 4, sweatling: expect.objectContaining({ subjectName: 'Four' }) },
	]);
});

test('the sequence follows the order of success, so a slow Generation is not skipped by a later cursor', async () => {
	const app = await bootApp();
	const slow = app.fakes.imageModel.holdNext();
	await app.twitch.say(BROADCASTER, '!aisweatling Slow');
	const watcher = await app.ws();
	await app.twitch.say(BROADCASTER, '!aisweatling Fast');
	await watcher.received(1);
	expect(watcher.messages.at(-1)).toMatchObject({ seq: 1, sweatling: { subjectName: 'Fast' } });

	slow.release();
	await app.idle();
	const client = await app.ws({ after: 1 });

	expect(client.messages).toEqual([
		{ type: 'sweatling', seq: 2, sweatling: expect.objectContaining({ subjectName: 'Slow' }) },
		{ type: 'live', seq: 2 },
	]);
});

test('a client without a cursor gets no replay', async () => {
	const app = await bootApp();
	await sweatlingsFor(app, 'One', 'Two');

	const client = await app.ws();

	expect(client.messages).toEqual([{ type: 'live', seq: 2 }]);
});

test('what was missed during a restart is replayed from the database', async () => {
	const app = await bootApp();
	const before = await app.ws();
	await sweatlingsFor(app, 'One');
	await before.sync();
	expect(before.seqs()).toEqual([1]);

	await app.restart();
	await before.closed;
	await sweatlingsFor(app, 'Two', 'Three');
	const after = await app.ws({ after: 1 });

	expect(after.messages).toEqual([
		{ type: 'sweatling', seq: 2, sweatling: expect.objectContaining({ subjectName: 'Two' }) },
		{ type: 'sweatling', seq: 3, sweatling: expect.objectContaining({ subjectName: 'Three' }) },
		{ type: 'live', seq: 3 },
	]);
});

test('a client exactly at the replay limit is caught up', async () => {
	const app = await bootApp({ replayLimit: 2 });
	await sweatlingsFor(app, 'One', 'Two', 'Three');

	const client = await app.ws({ after: 1 });

	expect(client.seqs()).toEqual([2, 3]);
	expect(client.messages.at(-1)).toEqual({ type: 'live', seq: 3 });
});

test('a client further behind than the replay limit is told so and only gets live messages', async () => {
	const app = await bootApp({ replayLimit: 2 });
	await sweatlingsFor(app, 'One', 'Two', 'Three');

	const client = await app.ws({ after: 0 });
	await sweatlingsFor(app, 'Four');
	await client.sync();

	expect(client.messages).toEqual([
		{ type: 'too_far_behind', replayLimit: 2 },
		{ type: 'live', seq: 3 },
		{ type: 'sweatling', seq: 4, sweatling: expect.objectContaining({ subjectName: 'Four' }) },
	]);
});

test('a cursor ahead of the database starts from what exists', async () => {
	const app = await bootApp();
	await sweatlingsFor(app, 'One');

	const client = await app.ws({ after: 50 });
	await sweatlingsFor(app, 'Two');
	await client.sync();

	expect(client.messages).toEqual([
		{ type: 'live', seq: 1 },
		{ type: 'sweatling', seq: 2, sweatling: expect.objectContaining({ subjectName: 'Two' }) },
	]);
});

test('a malformed cursor is refused', async () => {
	const app = await bootApp();

	for (const after of ['abc', '-1', '1.5', '']) {
		await expect(app.ws({ after })).rejects.toThrow('refused with HTTP 400');
	}
});

test('whatever a client sends is ignored', async () => {
	const app = await bootApp();
	await sweatlingsFor(app, 'One');
	const client = await app.ws();

	client.send('{"after":0}');
	client.send('!aisweatling Sneaky');
	await client.sync();
	await sweatlingsFor(app, 'Two');
	await client.sync();

	expect(client.messages).toEqual([
		{ type: 'live', seq: 1 },
		{ type: 'sweatling', seq: 2, sweatling: expect.objectContaining({ subjectName: 'Two' }) },
	]);
	expect(await app.db.selectFrom('generations').select('subject_name').orderBy('id').execute()).toEqual([
		{ subject_name: 'One' },
		{ subject_name: 'Two' },
	]);
});

test('a Sweatling that reached a client by replay is not sent again when it is pushed live', async () => {
	const app = await bootApp();
	const watcher = await app.ws();
	// Twitch chat is slow: the Generation has succeeded but clients have not been told yet.
	const chatAnswers = Promise.withResolvers<void>();
	const send = app.fakes.twitchChat.send;
	app.fakes.twitchChat.send = async (text) => {
		await chatAnswers.promise;
		return send(text);
	};
	await app.twitch.say(BROADCASTER, '!aisweatling One');
	await vi.waitFor(async () => {
		const { status } = await app.db.selectFrom('generations').select('status').executeTakeFirstOrThrow();
		expect(status).toBe('succeeded');
	});

	const client = await app.ws({ after: 0 });
	expect(client.seqs()).toEqual([1]);
	chatAnswers.resolve();
	await app.idle();
	await client.sync();
	await watcher.sync();

	expect(client.messages.map((m) => m.type)).toEqual(['sweatling', 'live']);
	expect(watcher.seqs()).toEqual([1]);
});

test('Generations that succeed while clients are being replayed to are neither lost nor sent twice', async () => {
	const app = await bootApp();
	await sweatlingsFor(app, 'One', 'Two', 'Three');
	const racing = 8;
	const holds = [];
	for (let i = 0; i < racing; i++) {
		holds.push(app.fakes.imageModel.holdNext());
		await app.twitch.say(BROADCASTER, `!aisweatling Racer${i}`);
	}

	// Each client connects while another Generation is about to succeed.
	const connecting = holds.map((hold, i) => {
		const client = app.ws({ after: i % 3 });
		hold.release();
		return client;
	});
	const clients = await Promise.all(connecting);
	await app.idle();

	const all = Array.from({ length: 3 + racing }, (_, i) => i + 1);
	for (const [i, client] of clients.entries()) {
		await client.sync();
		expect(client.seqs()).toEqual(all.slice(i % 3));
	}
});

test('a client that stops answering pings is dropped; one that answers stays', async () => {
	const app = await bootApp({ wsPingIntervalMs: 40 });
	const alive = await app.ws();
	const dead = await app.ws({ answerPings: false });

	expect(await dead.closed).toBe(1006);
	await sweatlingsFor(app, 'One');
	await alive.sync();

	expect(alive.seqs()).toEqual([1]);
	expect(dead.seqs()).toEqual([]);
});

test('clients that connect while a Sweatling is being made all get it', async () => {
	const app = await bootApp();
	await sweatlingsFor(app, 'One');

	// Enough connections that one of them is being caught up at the moment the Sweatling is recorded.
	const making = sweatlingsFor(app, 'Two');
	const clients = await Promise.all(Array.from({ length: 40 }, () => app.ws({ after: 1 })));
	await making;
	await Promise.all(clients.map((client) => client.sync()));

	expect(clients.map((client) => client.seqs())).toEqual(clients.map(() => [2]));
});
