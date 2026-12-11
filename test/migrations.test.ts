import { sql } from 'kysely';
import { expect, test } from 'vitest';
import { bootApp } from './harness/boot.ts';
import { BROADCASTER } from './harness/twitch.ts';

test('migrations are numbered without gaps or duplicates, and the first five keep their names', async () => {
	const app = await bootApp();

	const { rows } = await sql<{ name: string }>`select name from kysely_migration order by name`.execute(app.db);
	const names = rows.map((row) => row.name);

	expect(names.slice(0, 5)).toEqual([
		'0001_process_runs',
		'0002_users',
		'0003_twitch_tokens',
		'0004_bot_admins',
		'0005_generations',
	]);
	expect(names.map((name) => Number(name.slice(0, 4)))).toEqual(names.map((_, index) => index + 1));
});

test('Mute is kept in the single settings row next to the Theme, and there is no mute table', async () => {
	const app = await bootApp();

	await app.twitch.say(BROADCASTER, '!settheme Pirates');
	await app.twitch.say(BROADCASTER, '!aimute');

	const settings = await sql<{ theme: string; muted: boolean }>`select theme, muted from settings`.execute(app.db);
	expect(settings.rows).toEqual([{ theme: 'Pirates', muted: true }]);
	const mute = await sql<{ found: string | null }>`select to_regclass('mute') as found`.execute(app.db);
	expect(mute.rows).toEqual([{ found: null }]);
});
