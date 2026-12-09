import type { Generated, GeneratedAlways } from 'kysely';

// Table types for Kysely. Keep in step with src/db/migrations.

export interface ProcessRunsTable {
	id: GeneratedAlways<number>;
	started_at: Date;
	last_heartbeat_at: Date;
	stopped_at: Date | null;
}

export interface UsersTable {
	twitch_user_id: string;
	login: string;
	display_name: string;
	first_seen_at: Date;
	last_seen_at: Date;
}

export interface TwitchTokensTable {
	singleton: Generated<boolean>;
	access_token: string;
	refresh_token: string | null;
	scope: string[];
	expires_in: number | null;
	obtainment_timestamp: number;
	updated_at: Date;
}

export interface Database {
	process_runs: ProcessRunsTable;
	twitch_tokens: TwitchTokensTable;
	users: UsersTable;
}
