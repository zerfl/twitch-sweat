import { sql } from 'kysely';
import { expect, onTestFinished, test } from 'vitest';
import { createDatabase } from '../src/db/database.ts';
import { migrateToLatest } from '../src/db/migrate.ts';
import { bootApp } from './harness/boot.ts';
import { createEmptyDatabase } from './harness/postgres.ts';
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

test('moving Styles into the database gives every keyword a Sweatling already carries a row, retired', async () => {
	const db = createDatabase(await createEmptyDatabase());
	onTestFinished(() => db.destroy());
	await migrateToLatest(db, '0012_votes');
	const sweatling = (style: string | null) =>
		sql`
			insert into generations (trigger_kind, source, subject_name, style, status, created_at)
			values ('subscribing', 'import', 'Someone', ${style}, 'succeeded', now())
		`.execute(db);
	await sweatling('cavepainting');
	await sweatling('cavepainting');
	await sweatling('pixel');
	await sweatling('takahashi');
	await sweatling(null);

	await migrateToLatest(db);

	const styles = await db
		.selectFrom('styles as s')
		.leftJoin('style_revisions as r', 'r.style_keyword', 's.keyword')
		.select(['s.keyword', 's.retired_at', 'r.number'])
		.where('s.keyword', 'in', ['cavepainting', 'pixel', 'takahashi'])
		.orderBy('s.keyword')
		.execute();
	expect(styles.map((style) => [style.keyword, style.retired_at !== null, style.number])).toEqual([
		['cavepainting', true, null],
		['pixel', false, 1],
		['takahashi', true, 1],
	]);
	const { count } = await db
		.selectFrom('styles')
		.select((eb) => eb.fn.countAll<number>().as('count'))
		.executeTakeFirstOrThrow();
	// 26 in use, 8 the old bot dropped, and cavepainting.
	expect(Number(count)).toBe(35);
	expect(await db.selectFrom('generations').select('style_revision_id').execute()).toEqual(
		Array.from({ length: 5 }, () => ({ style_revision_id: null })),
	);
});
