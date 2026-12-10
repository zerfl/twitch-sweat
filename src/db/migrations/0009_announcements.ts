import { sql, type Kysely } from 'kysely';

export async function up(db: Kysely<unknown>): Promise<void> {
	await db.schema
		.createTable('announcements')
		.addColumn('id', 'bigint', (c) => c.generatedAlwaysAsIdentity().primaryKey())
		.addColumn('generation_id', 'bigint', (c) => c.notNull().references('generations.id'))
		.addColumn('destination', 'text', (c) => c.notNull().check(sql`destination in ('twitch', 'discord', 'websocket')`))
		// Which Discord channel; null for the other destinations.
		.addColumn('channel_id', 'text')
		.addColumn('status', 'text', (c) => c.notNull().check(sql`status in ('sent', 'muted', 'failed')`))
		.addColumn('created_at', 'timestamptz', (c) => c.notNull())
		.execute();
	await db.schema.createIndex('announcements_generation_idx').on('announcements').column('generation_id').execute();
}
