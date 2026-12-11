import { spawn } from 'node:child_process';
import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, onTestFinished, test } from 'vitest';
import type { z } from 'zod';
import { examples, feedExamples } from '../src/adapters/http/docs/openapi.ts';
import * as schemas from '../src/adapters/http/docs/schemas.ts';
import { apiRoutes } from '../src/adapters/http/server.ts';
import { bootApp, type TestApp } from './harness/boot.ts';
import { BROADCASTER } from './harness/twitch.ts';

const viewer = { id: '2001', login: 'cheese_wizard', displayName: 'Cheese_Wizard' };

const schemaOf: Record<keyof typeof examples, z.ZodType> = {
	Sweatling: schemas.sweatling,
	SweatlingPage: schemas.sweatlingPage,
	Health: schemas.health,
	Error: schemas.error,
	Stats: schemas.stats,
	UserStats: schemas.userStats,
};

async function sweatlingsFor(app: TestApp, ...names: string[]) {
	for (const name of names) {
		await app.twitch.say(BROADCASTER, `!aisweatling ${name}`);
		await app.idle();
	}
}

const spec = async (app: TestApp) => (await app.get('/openapi.json')).json() as Promise<any>;

test('the OpenAPI document describes exactly the routes the API has', async () => {
	const app = await bootApp();

	const documented = Object.keys((await spec(app)).paths).map((path) => path.replaceAll(/\{(\w+)\}/g, ':$1'));

	expect(documented.toSorted()).toEqual(apiRoutes.map((route) => route.path).toSorted());
});

test('every example answer in the documentation fits its schema', () => {
	for (const [name, example] of Object.entries(examples)) {
		expect(schemaOf[name as keyof typeof examples].safeParse(example).error, name).toBeUndefined();
	}
	for (const message of feedExamples) {
		expect(schemas.feedMessage.safeParse(message).error, message.type).toBeUndefined();
	}
});

test('what the API really answers fits the documented schemas', async () => {
	const app = await bootApp({ replayLimit: 1 });
	app.fakes.twitchUsers.add(viewer);
	await sweatlingsFor(app, 'cheese_wizard pixel', 'Großmeister');
	const [first] = await app.db.selectFrom('generations').select('id').orderBy('id').execute();

	const answers: [string, number, z.ZodType][] = [
		['/sweatlings', 200, schemas.sweatlingPage],
		['/sweatlings?limit=1', 200, schemas.sweatlingPage],
		[`/sweatlings/${first!.id}`, 200, schemas.sweatling],
		['/sweatlings/999999', 404, schemas.error],
		['/sweatlings?limit=0', 400, schemas.error],
		['/users/cheese_wizard/sweatlings', 200, schemas.sweatlingPage],
		['/users/nobody/sweatlings', 200, schemas.sweatlingPage],
		['/stats', 200, schemas.stats],
		['/stats?from=2026-01-01&top=3', 200, schemas.stats],
		['/stats?from=yesterday', 400, schemas.error],
		['/users/cheese_wizard/stats', 200, schemas.userStats],
		['/users/nobody/stats', 404, schemas.error],
		['/health', 200, schemas.health],
		['/nowhere', 404, schemas.error],
	];
	for (const [path, status, schema] of answers) {
		const response = await app.get(path);
		expect(response.status, path).toBe(status);
		expect(schema.safeParse(await response.json()).error, path).toBeUndefined();
	}

	// One connection that is replayed to, one that is too far behind.
	for (const after of [1, 0]) {
		const client = await app.ws({ after });
		expect(client.messages.length).toBeGreaterThan(1);
		for (const message of client.messages) {
			expect(schemas.feedMessage.safeParse(message).error, JSON.stringify(message)).toBeUndefined();
		}
	}
});

test('the reference page, the guide and the examples are served and point at the public address', async () => {
	const app = await bootApp();

	for (const path of ['/', '/docs']) {
		const page = await app.get(path);
		expect(page.headers.get('content-type')).toContain('text/html');
		expect(await page.text()).toContain('/openapi.json');
	}

	const document = await spec(app);
	expect(document.servers).toEqual([{ url: app.url }]);
	expect(document.info.description).toContain(`${app.url.replace('http', 'ws')}/ws?after=41`);
	expect(document.info.description).not.toMatch(/\{\{[A-Z_]+\}\}/);

	// Every link in the guide to something this server serves leads somewhere.
	const links = new Set<string>(document.info.description.match(new RegExp(`${app.url}/[\\w./-]+`, 'g')));
	expect(links.size).toBeGreaterThan(10);
	for (const link of links) {
		if (link.endsWith('/ws')) continue;
		const response = await fetch(link);
		expect(response.status, link).toBe(200);
		expect(await response.text(), link).not.toMatch(/\{\{[A-Z_]+\}\}/);
	}

	const client = await app.get('/sweatling-client.js');
	expect(client.headers.get('content-type')).toContain('text/javascript');
	expect(client.headers.get('access-control-allow-origin')).toBe('*');

	const stackblitz = await (await app.get('/examples/gallery/stackblitz')).text();
	expect(stackblitz).toContain('action="https://stackblitz.com/run');
	expect(stackblitz).toContain(`import { createSweatlingClient } from '${app.url}/sweatling-client.js'`);

	expect((await app.get('/examples/nothing')).status).toBe(404);
	expect((await app.get('/examples/follow.mjs/stackblitz')).status).toBe(404);
});

/** Downloads what a reader would, into a fresh folder. */
async function download(app: TestApp, ...paths: string[]) {
	const folder = await mkdtemp(join(tmpdir(), 'sweatling-docs-'));
	for (const path of paths) {
		await writeFile(join(folder, path.split('/').at(-1)!), await (await app.get(path)).text());
	}
	return folder;
}

test('the follow example, as served, prints new Sweatlings and resumes from its saved cursor', async () => {
	const app = await bootApp();
	const folder = await download(app, '/sweatling-client.js', '/examples/follow.mjs');

	const run = () => {
		const child = spawn(process.execPath, ['follow.mjs'], { cwd: folder });
		onTestFinished(() => void child.kill());
		let output = '';
		child.stdout.on('data', (chunk) => (output += chunk));
		child.stderr.on('data', (chunk) => (output += chunk));
		const printed = (text: string) => expect.poll(() => output, { timeout: 10_000 }).toContain(text);
		return { child, printed };
	};

	const first = run();
	await first.printed('[live]');
	await sweatlingsFor(app, 'Alpha');
	await first.printed('#1 Alpha (manual) https://images.test/img-1.png');
	await expect.poll(() => readFile(join(folder, 'sweatling-cursor.txt'), 'utf8').catch(() => '')).toBe('1');
	first.child.kill();

	// Made while the script was not running.
	await sweatlingsFor(app, 'Beta');
	const second = run();
	await second.printed('Resuming after 1.');
	await second.printed('#2 Beta (manual)');
});

test('the download example, as served, walks every page of a person', async () => {
	const app = await bootApp();
	app.fakes.twitchUsers.add(viewer);
	await sweatlingsFor(app, 'cheese_wizard', 'cheese_wizard', 'someone_else');
	const folder = await download(app, '/sweatling-client.js', '/examples/download.mjs');

	const child = spawn(process.execPath, ['download.mjs', 'Cheese_Wizard', 'out'], { cwd: folder });
	let output = '';
	child.stdout.on('data', (chunk) => (output += chunk));
	child.stderr.on('data', (chunk) => (output += chunk));
	await new Promise((resolve) => child.on('exit', resolve));

	// The fake image host is not on the network, so each image is reported instead of saved.
	expect(output.match(/skipped https:\/\/images\.test\/img-\d\.png: unreachable/g)).toHaveLength(2);
	expect(output).not.toContain('img-3');
});

test('the complete WebSocket client printed in the guide delivers everything once, in order', async () => {
	const app = await bootApp({ replayLimit: 2 });
	await sweatlingsFor(app, 'One', 'Two', 'Three', 'Four', 'Five');

	const guide: string = (await spec(app)).info.description;
	const code = guide.split('### A complete client')[1]!.match(/```js\n([\s\S]*?)```/)![1]!;
	// As a reader resuming from a saved cursor would start it.
	const resuming = code.replace('let cursor = null;', 'let cursor = 0;');
	expect(resuming).not.toBe(code);

	const sockets: WebSocket[] = [];
	let over = false;
	class TrackedSocket extends WebSocket {
		constructor(url: string) {
			super(url);
			sockets.push(this);
			if (over) this.close();
		}
	}
	onTestFinished(() => {
		over = true;
		for (const socket of sockets) socket.close();
	});
	const printed: string[] = [];
	const log = (...parts: unknown[]) => void printed.push(parts.join(' '));
	const delays: number[] = [];
	const soon = (run: () => void, ms: number) => {
		delays.push(ms);
		return setTimeout(run, 10);
	};
	new Function('WebSocket', 'console', 'setTimeout', resuming)(TrackedSocket, { log }, soon);

	// Too far behind for a replay, so all five come over HTTP.
	const names = () => printed.map((line) => line.split(' ')[0]);
	await expect.poll(names).toEqual(['One', 'Two', 'Three', 'Four', 'Five']);

	await sweatlingsFor(app, 'Six');
	await expect.poll(names).toEqual(['One', 'Two', 'Three', 'Four', 'Five', 'Six']);

	// Two made while disconnected are within the replay limit.
	const dropped = sockets.at(-1)!;
	dropped.close();
	await new Promise((resolve) => dropped.addEventListener('close', resolve));
	expect(delays).toEqual([2000]);
	await sweatlingsFor(app, 'Seven', 'Eight');
	await expect.poll(names).toEqual(['One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight']);
});
