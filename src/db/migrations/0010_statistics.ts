import { sql, type Kysely } from 'kysely';

export async function up(db: Kysely<unknown>): Promise<void> {
	await db.schema
		.createTable('command_invocations')
		.addColumn('id', 'bigint', (c) => c.generatedAlwaysAsIdentity().primaryKey())
		.addColumn('command', 'text', (c) => c.notNull())
		.addColumn('source', 'text', (c) => c.notNull().check(sql`source in ('twitch', 'discord')`))
		// The caller is a Twitch user or, for the Operator, a Discord user.
		.addColumn('caller_user_id', 'text', (c) => c.references('users.twitch_user_id'))
		.addColumn('caller_discord_id', 'text')
		.addColumn('permitted', 'boolean', (c) => c.notNull())
		.addColumn('created_at', 'timestamptz', (c) => c.notNull())
		.execute();
	await db.schema
		.createIndex('command_invocations_created_idx')
		.on('command_invocations')
		.column('created_at')
		.execute();

	await db.schema
		.createTable('connection_events')
		.addColumn('id', 'bigint', (c) => c.generatedAlwaysAsIdentity().primaryKey())
		.addColumn('service', 'text', (c) => c.notNull().check(sql`service in ('twitch', 'discord')`))
		.addColumn('event', 'text', (c) => c.notNull().check(sql`event in ('connected', 'disconnected')`))
		.addColumn('reason', 'text')
		.addColumn('created_at', 'timestamptz', (c) => c.notNull())
		.execute();
	await db.schema.createIndex('connection_events_created_idx').on('connection_events').column('created_at').execute();

	await db.schema.createIndex('generations_created_idx').on('generations').column('created_at').execute();
}
