import { sql, type Kysely } from 'kysely';

export async function up(db: Kysely<unknown>): Promise<void> {
	await db.schema
		.createTable('twitch_tokens')
		// One row: the bot's current token set.
		.addColumn('singleton', 'boolean', (c) =>
			c
				.primaryKey()
				.defaultTo(true)
				.check(sql`singleton`),
		)
		.addColumn('access_token', 'text', (c) => c.notNull())
		.addColumn('refresh_token', 'text')
		.addColumn('scope', sql`text[]`, (c) => c.notNull())
		.addColumn('expires_in', 'integer')
		.addColumn('obtainment_timestamp', 'bigint', (c) => c.notNull())
		.addColumn('updated_at', 'timestamptz', (c) => c.notNull())
		.execute();
}
