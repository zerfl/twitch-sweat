import type { Kysely } from 'kysely';

export async function up(db: Kysely<unknown>): Promise<void> {
	await db.schema
		.createTable('users')
		.addColumn('twitch_user_id', 'text', (c) => c.primaryKey())
		// Not unique: a released login can be taken by another account before the old row is refreshed.
		.addColumn('login', 'text', (c) => c.notNull())
		.addColumn('display_name', 'text', (c) => c.notNull())
		.addColumn('first_seen_at', 'timestamptz', (c) => c.notNull())
		.addColumn('last_seen_at', 'timestamptz', (c) => c.notNull())
		.execute();
	await db.schema.createIndex('users_login_idx').on('users').column('login').execute();
}
