import { Migrator, type Migration } from 'kysely/migration';
import type { Db } from './database.ts';
import * as m0001 from './migrations/0001_process_runs.ts';
import * as m0002 from './migrations/0002_users.ts';
import * as m0003 from './migrations/0003_twitch_tokens.ts';
import * as m0004BotAdmins from './migrations/0004_bot_admins.ts';
import * as m0005Generations from './migrations/0005_generations.ts';
import * as m0006Meanings from './migrations/0006_meanings.ts';
import * as m0007Settings from './migrations/0007_settings.ts';
import * as m0008OptOutsAndBans from './migrations/0008_opt_outs_and_bans.ts';
import * as m0009Announcements from './migrations/0009_announcements.ts';
import * as m0010Statistics from './migrations/0010_statistics.ts';
import * as m0011GenerationOutcome from './migrations/0011_generation_outcome.ts';
import * as m0012Votes from './migrations/0012_votes.ts';
import * as m0013Styles from './migrations/0013_styles.ts';

// Applied in key order. Never edit a migration that has shipped; add a new one.
const migrations: Record<string, Migration> = {
	'0001_process_runs': m0001,
	'0002_users': m0002,
	'0003_twitch_tokens': m0003,
	'0004_bot_admins': m0004BotAdmins,
	'0005_generations': m0005Generations,
	'0006_meanings': m0006Meanings,
	'0007_settings': m0007Settings,
	'0008_opt_outs_and_bans': m0008OptOutsAndBans,
	'0009_announcements': m0009Announcements,
	'0010_statistics': m0010Statistics,
	'0011_generation_outcome': m0011GenerationOutcome,
	'0012_votes': m0012Votes,
	'0013_styles': m0013Styles,
};

/** Applies pending migrations and returns their names. `upTo` stops after that one, to test a later one on existing rows. */
export async function migrateToLatest(db: Db, upTo?: string): Promise<string[]> {
	const migrator = new Migrator({ db, provider: { getMigrations: async () => migrations } });
	const { error, results } = await (upTo ? migrator.migrateTo(upTo) : migrator.migrateToLatest());
	if (error) throw error;
	return (results ?? []).map((r) => r.migrationName);
}
