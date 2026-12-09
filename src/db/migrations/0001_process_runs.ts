import type { Kysely } from 'kysely';

export async function up(db: Kysely<unknown>): Promise<void> {
	await db.schema
		.createTable('process_runs')
		.addColumn('id', 'bigint', (c) => c.primaryKey().generatedAlwaysAsIdentity())
		.addColumn('started_at', 'timestamptz', (c) => c.notNull())
		.addColumn('last_heartbeat_at', 'timestamptz', (c) => c.notNull())
		// Null until a clean stop; a crashed run keeps only its last heartbeat.
		.addColumn('stopped_at', 'timestamptz')
		.execute();
}
