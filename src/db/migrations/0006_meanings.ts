import { sql, type Kysely } from 'kysely';

// Keyed by account when the name is one, otherwise by the lowercase name.
export async function up(db: Kysely<unknown>): Promise<void> {
	await db.schema
		.createTable('meanings')
		.addColumn('id', 'bigint', (c) => c.generatedAlwaysAsIdentity().primaryKey())
		.addColumn('twitch_user_id', 'text', (c) => c.unique().references('users.twitch_user_id'))
		.addColumn('name', 'text', (c) => c.unique())
		.addColumn('meaning', 'text', (c) => c.notNull())
		.addColumn('set_by_user_id', 'text', (c) => c.references('users.twitch_user_id'))
		.addColumn('set_at', 'timestamptz', (c) => c.notNull())
		.addCheckConstraint('meanings_one_key', sql`(twitch_user_id is null) <> (name is null)`)
		.execute();
}
