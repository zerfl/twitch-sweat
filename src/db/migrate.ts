import { Migrator, type Migration } from 'kysely/migration';
import type { Db } from './database.ts';
import * as m0001 from './migrations/0001_process_runs.ts';

// Applied in key order. Never edit a migration that has shipped; add a new one.
const migrations: Record<string, Migration> = {
	'0001_process_runs': m0001,
};

/** Applies pending migrations and returns their names. */
export async function migrateToLatest(db: Db): Promise<string[]> {
	const migrator = new Migrator({ db, provider: { getMigrations: async () => migrations } });
	const { error, results } = await migrator.migrateToLatest();
	if (error) throw error;
	return (results ?? []).map((r) => r.migrationName);
}
