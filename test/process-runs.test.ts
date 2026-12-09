import { expect, test } from 'vitest';
import { bootApp, type TestApp } from './harness/boot.ts';

const runs = (app: TestApp) => app.db.selectFrom('process_runs').selectAll().orderBy('id').execute();

test('a process start is recorded', async () => {
	const app = await bootApp();

	expect(await runs(app)).toEqual([
		{
			id: 1,
			started_at: new Date('2026-01-01T00:00:00.000Z'),
			last_heartbeat_at: new Date('2026-01-01T00:00:00.000Z'),
			stopped_at: null,
		},
	]);
});

test('a heartbeat is recorded every 30 seconds while running', async () => {
	const app = await bootApp();

	await app.fakes.clock.advance(29_000);
	expect((await runs(app))[0]?.last_heartbeat_at).toEqual(new Date('2026-01-01T00:00:00.000Z'));

	await app.fakes.clock.advance(1_000);
	expect((await runs(app))[0]?.last_heartbeat_at).toEqual(new Date('2026-01-01T00:00:30.000Z'));

	await app.fakes.clock.advance(60_000);
	expect((await runs(app))[0]).toMatchObject({
		started_at: new Date('2026-01-01T00:00:00.000Z'),
		last_heartbeat_at: new Date('2026-01-01T00:01:30.000Z'),
		stopped_at: null,
	});
});

test('a clean stop is recorded and ends the heartbeat', async () => {
	const app = await bootApp();
	await app.fakes.clock.advance(45_000);

	await app.stop();
	await app.fakes.clock.advance(120_000);

	expect(await runs(app)).toMatchObject([
		{
			last_heartbeat_at: new Date('2026-01-01T00:00:30.000Z'),
			stopped_at: new Date('2026-01-01T00:00:45.000Z'),
		},
	]);
});

test('each start gets its own run on a database that is already migrated', async () => {
	const app = await bootApp();
	await app.fakes.clock.advance(10_000);

	await app.restart();
	await app.fakes.clock.advance(30_000);

	expect(await runs(app)).toMatchObject([
		{
			id: 1,
			started_at: new Date('2026-01-01T00:00:00.000Z'),
			stopped_at: new Date('2026-01-01T00:00:10.000Z'),
		},
		{
			id: 2,
			started_at: new Date('2026-01-01T00:00:10.000Z'),
			last_heartbeat_at: new Date('2026-01-01T00:00:40.000Z'),
			stopped_at: null,
		},
	]);
});
