import { sql, type Kysely } from 'kysely';

// One row, created here so settings are only ever updated.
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
		.addColumn('muted', 'boolean', (c) => c.notNull().defaultTo(false))
		.addColumn('muted_updated_at', 'timestamptz')
		.execute();
	await sql`insert into settings default values`.execute(db);
}
