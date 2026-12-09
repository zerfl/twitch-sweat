import { expect, test } from 'vitest';
import { bootApp } from './harness/boot.ts';

test('health endpoint reports the app and database as up', async () => {
	const app = await bootApp();

	const res = await app.get('/health');

	expect(res.status).toBe(200);
	expect(await res.json()).toEqual({ status: 'ok', app: 'up', database: 'up' });
});

test('health endpoint reports the database as down when it cannot be reached', async () => {
	const app = await bootApp();
	await app.db.destroy();

	const res = await app.get('/health');

	expect(res.status).toBe(503);
	expect(await res.json()).toEqual({ status: 'unavailable', app: 'up', database: 'down' });
});
