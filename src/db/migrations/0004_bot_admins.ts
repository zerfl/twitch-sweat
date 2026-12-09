import type { Kysely } from 'kysely';

// The Broadcaster is a Bot Admin without a row.
export async function up(db: Kysely<unknown>): Promise<void> {
	await db.schema
		.createTable('bot_admins')
		.addColumn('twitch_user_id', 'text', (c) => c.primaryKey().references('users.twitch_user_id'))
		.addColumn('added_by', 'text', (c) => c.notNull())
		.addColumn('added_by_user_id', 'text', (c) => c.references('users.twitch_user_id'))
		.addColumn('added_at', 'timestamptz', (c) => c.notNull())
		.execute();
}
