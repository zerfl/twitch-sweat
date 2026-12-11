import { expect, test } from 'vitest';
import { VERSION } from '../src/version.ts';
import { bootApp } from './harness/boot.ts';

test('health endpoint reports the app and database as up', async () => {
	const app = await bootApp();

	const res = await app.get('/health');

	expect(res.status).toBe(200);
	expect(await res.json()).toEqual({ status: 'ok', version: VERSION, app: 'up', database: 'up' });
});

test('health endpoint reports the database as down when it cannot be reached', async () => {
	const app = await bootApp();
	await app.db.destroy();

	const res = await app.get('/health');

	expect(res.status).toBe(503);
	expect(await res.json()).toEqual({ status: 'unavailable', version: VERSION, app: 'up', database: 'down' });
});
