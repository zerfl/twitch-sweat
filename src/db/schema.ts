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

export interface BotAdminsTable {
	twitch_user_id: string;
	added_by: 'twitch_user' | 'operator';
	/** Null when the Operator added them. */
	added_by_user_id: string | null;
	added_at: Date;
}

export interface GenerationsTable {
	id: GeneratedAlways<number>;
	trigger_kind: string;
	source: 'twitch' | 'discord' | 'import';
	twitch_message_id: string | null;
	subject_name: string;
	recipient_user_id: string | null;
	requester_user_id: string | null;
	gifter_user_id: string | null;
	community_gift_id: string | null;
	sub_tier: string | null;
	months: number | null;
	theme: string | null;
	/** Style keyword. */
	style: string | null;
	status: 'pending' | 'succeeded' | 'failed';
	image_id: string | null;
	/** Set when the Generation succeeds, from `generation_delivery_seq`. */
	delivery_seq: number | null;
	created_at: Date;
	completed_at: Date | null;
}

export interface AttemptsTable {
	id: GeneratedAlways<number>;
	generation_id: number;
	number: number;
	/** The image prompt the text model wrote. */
	prompt: string | null;
	text_model: string | null;
	image_model: string | null;
	text_ms: number | null;
	image_ms: number | null;
	upload_ms: number | null;
	text_input_tokens: number | null;
	text_output_tokens: number | null;
	image_input_tokens: number | null;
	image_output_tokens: number | null;
	outcome: 'succeeded' | 'failed';
	failure_stage: 'text' | 'image' | 'upload' | null;
	failure_reason: string | null;
	started_at: Date;
	finished_at: Date;
}

/** Always exactly one row. */
export interface SettingsTable {
	singleton: Generated<boolean>;
	theme: string | null;
	theme_updated_at: Date | null;
}

/** Exactly one of `twitch_user_id` and `name` is set. */
export interface MeaningsTable {
	id: GeneratedAlways<number>;
	twitch_user_id: string | null;
	/** Lowercase; for names that are not a Twitch account. */
	name: string | null;
	meaning: string;
	/** Null when imported. */
	set_by_user_id: string | null;
	set_at: Date;
}

export interface Database {
	meanings: MeaningsTable;
	settings: SettingsTable;
	attempts: AttemptsTable;
	generations: GenerationsTable;
	bot_admins: BotAdminsTable;
	process_runs: ProcessRunsTable;
	twitch_tokens: TwitchTokensTable;
	users: UsersTable;
}
