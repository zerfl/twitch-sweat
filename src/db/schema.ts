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
	added_by: 'twitch_user' | 'operator' | 'import';
	/** Null when the Operator or the import added them. */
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
	/** How many subs a mass gift (`community_sub_gift`) gave away. */
	gift_total: number | null;
	sub_tier: string | null;
	months: number | null;
	/** The Meaning and Theme in force when the Generation was created; every Attempt uses these. */
	meaning: string | null;
	theme: string | null;
	/** Style keyword. */
	style: string | null;
	/** The wording it was made with; null for imported ones and those from before Revisions. */
	style_revision_id: number | null;
	/** `skipped`: no longer wanted by the time an Attempt was due. */
	status: 'pending' | 'succeeded' | 'failed' | 'skipped';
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
	muted: Generated<boolean>;
	muted_updated_at: Date | null;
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

/** Shape shared by `opt_outs` and `banned_gifters`. Exactly one of `twitch_user_id` and `login` is set. */
export interface PersonListTable {
	id: GeneratedAlways<number>;
	twitch_user_id: string | null;
	/** Lowercase. Only on rows for a name that is no Twitch account. */
	login: string | null;
	added_by: 'twitch_user' | 'import';
	added_by_user_id: string | null;
	added_at: Date;
}

export interface SkippedTriggersTable {
	id: GeneratedAlways<number>;
	trigger_kind: string;
	source: 'twitch' | 'discord';
	twitch_message_id: string | null;
	/** Who the Sweatling would have been for. */
	subject_name: string | null;
	recipient_user_id: string | null;
	gifter_user_id: string | null;
	community_gift_id: string | null;
	requester_user_id: string | null;
	reason: 'opted_out' | 'banned_gifter' | 'anonymous_gifter' | 'anonymous_chatter';
	created_at: Date;
}

export interface AnnouncementsTable {
	id: GeneratedAlways<number>;
	generation_id: number;
	destination: 'twitch' | 'discord' | 'websocket';
	/** Which Discord channel; null for the other destinations. */
	channel_id: string | null;
	/** The Discord message posted; null for the other destinations and for a post that failed. */
	message_id: string | null;
	status: 'sent' | 'muted' | 'failed';
	created_at: Date;
}

export interface CommandInvocationsTable {
	id: GeneratedAlways<number>;
	/** Lowercase, without the `!`. */
	command: string;
	source: 'twitch' | 'discord';
	/** Twitch user ID; null for commands sent over Discord. */
	caller_user_id: string | null;
	/** Discord user ID; null for commands typed in Twitch chat. */
	caller_discord_id: string | null;
	permitted: boolean;
	created_at: Date;
}

export interface ConnectionEventsTable {
	id: GeneratedAlways<number>;
	service: 'twitch' | 'discord';
	event: 'connected' | 'disconnected';
	reason: string | null;
	created_at: Date;
}

/** Accounts that cast a Vote, with the names they had the last time. Fields as on `DiscordAccount`. */
export interface DiscordUsersTable {
	discord_user_id: string;
	username: string;
	display_name: string | null;
	server_nickname: string | null;
	first_seen_at: Date;
	last_seen_at: Date;
}

/** The history of Votes: one row each time a Vote is cast or withdrawn. */
export interface VoteEventsTable {
	id: GeneratedAlways<number>;
	generation_id: number;
	discord_user_id: string;
	direction: 'up' | 'down';
	event: 'cast' | 'withdrawn';
	/** The Discord message the thumb was on. */
	message_id: string;
	created_at: Date;
}

export interface StylesTable {
	/** Lowercase. */
	keyword: string;
	/** Null while in use. */
	retired_at: Date | null;
	created_at: Date;
}

/** One wording of a Style. Rows are never updated: the database refuses it (ADR 0002). */
export interface StyleRevisionsTable {
	id: GeneratedAlways<number>;
	style_keyword: string;
	number: number;
	name: string;
	description: string;
	created_at: Date;
}

export interface Database {
	meanings: MeaningsTable;
	settings: SettingsTable;
	announcements: AnnouncementsTable;
	attempts: AttemptsTable;
	generations: GenerationsTable;
	bot_admins: BotAdminsTable;
	process_runs: ProcessRunsTable;
	twitch_tokens: TwitchTokensTable;
	users: UsersTable;
	opt_outs: PersonListTable;
	banned_gifters: PersonListTable;
	skipped_triggers: SkippedTriggersTable;
	command_invocations: CommandInvocationsTable;
	connection_events: ConnectionEventsTable;
	discord_users: DiscordUsersTable;
	vote_events: VoteEventsTable;
	styles: StylesTable;
	style_revisions: StyleRevisionsTable;
}
