import { sql, type Kysely } from 'kysely';

export async function up(db: Kysely<unknown>): Promise<void> {
	// The Discord message of a channel Announcement: how a reaction is traced back to its Sweatling.
	await db.schema.alterTable('announcements').addColumn('message_id', 'text').execute();
	await db.schema.createIndex('announcements_message_idx').on('announcements').column('message_id').execute();

	await db.schema
		.createTable('discord_users')
		.addColumn('discord_user_id', 'text', (c) => c.primaryKey())
		.addColumn('username', 'text', (c) => c.notNull())
		.addColumn('display_name', 'text')
		.addColumn('server_nickname', 'text')
		.addColumn('first_seen_at', 'timestamptz', (c) => c.notNull())
		.addColumn('last_seen_at', 'timestamptz', (c) => c.notNull())
		.execute();

	await db.schema
		.createTable('vote_events')
		.addColumn('id', 'bigint', (c) => c.generatedAlwaysAsIdentity().primaryKey())
		.addColumn('generation_id', 'bigint', (c) => c.notNull().references('generations.id'))
		// No foreign key: a withdrawal can come from an account never seen casting.
		.addColumn('discord_user_id', 'text', (c) => c.notNull())
		.addColumn('direction', 'text', (c) => c.notNull().check(sql`direction in ('up', 'down')`))
		.addColumn('event', 'text', (c) => c.notNull().check(sql`event in ('cast', 'withdrawn')`))
		.addColumn('message_id', 'text', (c) => c.notNull())
		.addColumn('created_at', 'timestamptz', (c) => c.notNull())
		.execute();
	await db.schema.createIndex('vote_events_generation_idx').on('vote_events').column('generation_id').execute();
	await db.schema.createIndex('vote_events_message_idx').on('vote_events').column('message_id').execute();
}
