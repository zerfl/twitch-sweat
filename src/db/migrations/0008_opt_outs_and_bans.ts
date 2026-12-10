import { sql, type Kysely } from 'kysely';

// A row names a person by Twitch user ID, or by lowercase login alone when the name is no Twitch account.
const personList = (db: Kysely<unknown>, table: string) =>
	db.schema
		.createTable(table)
		.addColumn('id', 'bigint', (c) => c.generatedAlwaysAsIdentity().primaryKey())
		.addColumn('twitch_user_id', 'text', (c) => c.unique().references('users.twitch_user_id'))
		.addColumn('login', 'text', (c) => c.unique())
		.addColumn('added_by', 'text', (c) => c.notNull())
		.addColumn('added_by_user_id', 'text', (c) => c.references('users.twitch_user_id'))
		.addColumn('added_at', 'timestamptz', (c) => c.notNull())
		.addCheckConstraint(`${table}_one_key`, sql`(twitch_user_id is null) <> (login is null)`)
		.execute();

export async function up(db: Kysely<unknown>): Promise<void> {
	await personList(db, 'opt_outs');
	await personList(db, 'banned_gifters');

	await db.schema
		.createTable('skipped_triggers')
		.addColumn('id', 'bigint', (c) => c.generatedAlwaysAsIdentity().primaryKey())
		.addColumn('trigger_kind', 'text', (c) => c.notNull())
		.addColumn('source', 'text', (c) => c.notNull())
		.addColumn('twitch_message_id', 'text', (c) => c.unique())
		.addColumn('subject_name', 'text')
		.addColumn('recipient_user_id', 'text', (c) => c.references('users.twitch_user_id'))
		.addColumn('gifter_user_id', 'text', (c) => c.references('users.twitch_user_id'))
		.addColumn('requester_user_id', 'text', (c) => c.references('users.twitch_user_id'))
		.addColumn('community_gift_id', 'text')
		.addColumn('reason', 'text', (c) => c.notNull())
		.addColumn('created_at', 'timestamptz', (c) => c.notNull())
		.execute();
}
