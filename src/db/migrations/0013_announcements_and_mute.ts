import { sql, type Kysely } from 'kysely';

export async function up(db: Kysely<unknown>): Promise<void> {
	await db.schema
		.createTable('announcements')
		.addColumn('id', 'bigint', (c) => c.generatedAlwaysAsIdentity().primaryKey())
		.addColumn('generation_id', 'bigint', (c) => c.notNull().references('generations.id'))
		.addColumn('destination', 'text', (c) => c.notNull().check(sql`destination in ('twitch', 'discord', 'websocket')`))
		.addColumn('status', 'text', (c) => c.notNull().check(sql`status in ('sent', 'muted', 'failed')`))
		.addColumn('created_at', 'timestamptz', (c) => c.notNull())
		.execute();
	await db.schema.createIndex('announcements_generation_idx').on('announcements').column('generation_id').execute();

	// One row, created here so Mute is only ever updated.
	await db.schema
		.createTable('mute')
		.addColumn('singleton', 'boolean', (c) =>
			c
				.primaryKey()
				.defaultTo(true)
				.check(sql`singleton`),
		)
		.addColumn('muted', 'boolean', (c) => c.notNull().defaultTo(false))
		.addColumn('updated_at', 'timestamptz')
		.execute();
	await sql`insert into mute default values`.execute(db);
}
