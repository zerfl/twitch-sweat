import { sql, type Kysely } from 'kysely';

export async function up(db: Kysely<unknown>): Promise<void> {
	await sql`alter table generations drop constraint generations_status_check`.execute(db);
	await sql`
		alter table generations add constraint generations_status_check
		check (status in ('pending', 'succeeded', 'failed', 'skipped'))
	`.execute(db);

	await db.schema.alterTable('generations').addColumn('meaning', 'text').execute();
	await db.schema.alterTable('generations').addColumn('gift_total', 'integer').execute();
}
