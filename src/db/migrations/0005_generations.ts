import { sql, type Kysely } from 'kysely';

export async function up(db: Kysely<unknown>): Promise<void> {
	await db.schema
		.createTable('generations')
		.addColumn('id', 'bigint', (c) => c.generatedAlwaysAsIdentity().primaryKey())
		.addColumn('trigger_kind', 'text', (c) => c.notNull())
		.addColumn('source', 'text', (c) => c.notNull().check(sql`source in ('twitch', 'discord', 'import')`))
		.addColumn('twitch_message_id', 'text', (c) => c.unique())
		.addColumn('subject_name', 'text', (c) => c.notNull())
		.addColumn('recipient_user_id', 'text', (c) => c.references('users.twitch_user_id'))
		.addColumn('requester_user_id', 'text', (c) => c.references('users.twitch_user_id'))
		.addColumn('gifter_user_id', 'text', (c) => c.references('users.twitch_user_id'))
		.addColumn('community_gift_id', 'text')
		.addColumn('sub_tier', 'text')
		.addColumn('months', 'integer')
		.addColumn('theme', 'text')
		.addColumn('style', 'text')
		.addColumn('status', 'text', (c) => c.notNull().check(sql`status in ('pending', 'succeeded', 'failed')`))
		.addColumn('image_id', 'text', (c) => c.unique())
		// Order of success, not of creation: the cursor for WebSocket replay and "recent" paging.
		.addColumn('delivery_seq', 'bigint', (c) => c.unique())
		.addColumn('created_at', 'timestamptz', (c) => c.notNull())
		.addColumn('completed_at', 'timestamptz')
		.execute();
	await sql`create sequence generation_delivery_seq`.execute(db);
	await db.schema.createIndex('generations_recipient_idx').on('generations').column('recipient_user_id').execute();
	await db.schema.createIndex('generations_status_idx').on('generations').column('status').execute();

	await db.schema
		.createTable('attempts')
		.addColumn('id', 'bigint', (c) => c.generatedAlwaysAsIdentity().primaryKey())
		.addColumn('generation_id', 'bigint', (c) => c.notNull().references('generations.id'))
		.addColumn('number', 'integer', (c) => c.notNull())
		.addColumn('prompt', 'text')
		.addColumn('text_model', 'text')
		.addColumn('image_model', 'text')
		.addColumn('text_ms', 'integer')
		.addColumn('image_ms', 'integer')
		.addColumn('upload_ms', 'integer')
		.addColumn('text_input_tokens', 'integer')
		.addColumn('text_output_tokens', 'integer')
		.addColumn('image_input_tokens', 'integer')
		.addColumn('image_output_tokens', 'integer')
		.addColumn('outcome', 'text', (c) => c.notNull().check(sql`outcome in ('succeeded', 'failed')`))
		.addColumn('failure_stage', 'text', (c) => c.check(sql`failure_stage in ('text', 'image', 'upload')`))
		.addColumn('failure_reason', 'text')
		.addColumn('started_at', 'timestamptz', (c) => c.notNull())
		.addColumn('finished_at', 'timestamptz', (c) => c.notNull())
		.addUniqueConstraint('attempts_generation_number_key', ['generation_id', 'number'])
		.execute();
}
