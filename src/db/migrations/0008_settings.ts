import { sql, type Kysely } from 'kysely';

// One row, created here so settings are only ever updated. Mute joins it as its own column.
export async function up(db: Kysely<unknown>): Promise<void> {
	await db.schema
		.createTable('settings')
		.addColumn('singleton', 'boolean', (c) =>
			c
				.primaryKey()
				.defaultTo(true)
				.check(sql`singleton`),
		)
		.addColumn('theme', 'text')
		.addColumn('theme_updated_at', 'timestamptz')
		.execute();
	await sql`insert into settings default values`.execute(db);
}
