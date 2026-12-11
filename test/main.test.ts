import { VERSION } from '../src/version.ts';
import { expect, test } from 'vitest';
import { createDatabase } from '../src/db/database.ts';
import { createEmptyDatabase } from './harness/postgres.ts';
import { runMain, validEnv } from './harness/process.ts';

test('a missing key stops the app and names the key', async () => {
	const main = runMain(validEnv({ TWITCH_BROADCASTER_ID: undefined }));

	expect(await main.exited).toBe(1);
	expect(main.stderr()).toContain('TWITCH_BROADCASTER_ID');
});

test('malformed keys stop the app and each is named', async () => {
	const main = runMain(
		validEnv({ HTTP_PORT: 'eighty', OPENAI_IMAGES_PER_MINUTE: '0', CLOUDFLARE_IMAGES_URL: 'not a url' }),
	);

	expect(await main.exited).toBe(1);
	expect(main.stderr()).toContain('HTTP_PORT');
	expect(main.stderr()).toContain('OPENAI_IMAGES_PER_MINUTE');
	expect(main.stderr()).toContain('CLOUDFLARE_IMAGES_URL');
	expect(main.stderr()).not.toContain('TWITCH_BROADCASTER_ID');
});

test('a key left empty counts as missing', async () => {
	const main = runMain(validEnv({ DATABASE_URL: '' }));

	expect(await main.exited).toBe(1);
	expect(main.stderr()).toContain('DATABASE_URL');
});

test('the process migrates, serves health, logs JSON to stdout and stops cleanly on SIGTERM', async () => {
	const databaseUrl = await createEmptyDatabase();
	const main = runMain(validEnv({ DATABASE_URL: databaseUrl }));

	const listening = await main.waitForLog((line) => typeof line.port === 'number');
	const res = await fetch(`http://127.0.0.1:${listening.port}/health`);
	expect(await res.json()).toEqual({ status: 'ok', version: VERSION, app: 'up', database: 'up' });

	main.signal('SIGTERM');
	expect(await main.exited).toBe(0);
	expect(main.logs.find((line) => line.msg === 'started')).toMatchObject({ version: VERSION });

	expect(main.stdout().trim().split('\n').length).toBe(main.logs.length);
	expect(main.stderr()).toBe('');

	const db = createDatabase(databaseUrl);
	try {
		const runs = await db.selectFrom('process_runs').selectAll().execute();
		expect(runs).toHaveLength(1);
		expect(runs[0]?.stopped_at).toBeInstanceOf(Date);
	} finally {
		await db.destroy();
	}
});
