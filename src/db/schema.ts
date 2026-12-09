import type { GeneratedAlways } from 'kysely';

// Table types for Kysely. Keep in step with src/db/migrations.

export interface ProcessRunsTable {
	id: GeneratedAlways<number>;
	started_at: Date;
	last_heartbeat_at: Date;
	stopped_at: Date | null;
}

export interface Database {
	process_runs: ProcessRunsTable;
}
