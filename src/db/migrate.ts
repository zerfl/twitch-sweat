import { Migrator, type Migration } from 'kysely/migration';
import type { Db } from './database.ts';
import * as m0001 from './migrations/0001_process_runs.ts';
import * as m0002 from './migrations/0002_users.ts';
import * as m0003 from './migrations/0003_twitch_tokens.ts';
import * as m0004BotAdmins from './migrations/0004_bot_admins.ts';
import * as m0005Generations from './migrations/0005_generations.ts';
import * as m0008Meanings from './migrations/0008_meanings.ts';
import * as m0008Settings from './migrations/0008_settings.ts';
import * as m0012OptOutsAndBans from './migrations/0012_opt_outs_and_bans.ts';
import * as m0013AnnouncementsAndMute from './migrations/0013_announcements_and_mute.ts';
import * as m0014Statistics from './migrations/0014_statistics.ts';
import * as m0015ReviewFixes from './migrations/0015_review_fixes.ts';

// Applied in key order. Never edit a migration that has shipped; add a new one.
const migrations: Record<string, Migration> = {
	'0001_process_runs': m0001,
	'0002_users': m0002,
	'0003_twitch_tokens': m0003,
	'0004_bot_admins': m0004BotAdmins,
	'0005_generations': m0005Generations,
	'0008_meanings': m0008Meanings,
	'0008_settings': m0008Settings,
	'0012_opt_outs_and_bans': m0012OptOutsAndBans,
	'0013_announcements_and_mute': m0013AnnouncementsAndMute,
	'0014_statistics': m0014Statistics,
	'0015_review_fixes': m0015ReviewFixes,
};

/** Applies pending migrations and returns their names. */
export async function migrateToLatest(db: Db): Promise<string[]> {
	const migrator = new Migrator({ db, provider: { getMigrations: async () => migrations } });
	const { error, results } = await migrator.migrateToLatest();
	if (error) throw error;
	return (results ?? []).map((r) => r.migrationName);
}
