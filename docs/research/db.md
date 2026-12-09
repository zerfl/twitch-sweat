# Postgres: Kysely + pg, migrations, Testcontainers

Verified 2026-12-09 by running the code below against `postgres:17-alpine`: `kysely` **0.29.9**, `pg` **8.23.1**, `@types/pg` 8.23.1, `@testcontainers/postgresql` **12.2.2**, `vitest` 5.1.2. Two test files, each with its own database, ran in about 4 s including container start.

## Kysely 0.29: migration imports moved

`Migrator`, `Migration`, `MigrationProvider`, `FileMigrationProvider` are **no longer exported from `'kysely'`**. Importing them from the root typechecks as `KyselyTypeError<"import from 'kysely/migration' instead">` and produces confusing errors (`'up' does not exist in type ...`). Most examples online predate this.

```ts
import { Kysely, PostgresDialect, sql } from 'kysely';
import type { ColumnType, Generated, GeneratedAlways, Insertable, Selectable, Updateable } from 'kysely';
import { Migrator, type Migration, type MigrationProvider } from 'kysely/migration';
import pg from 'pg'; // CommonJS package: default import, then pg.Pool / pg.Client
```

## Connection

```ts
export function createDb(connectionString: string): Kysely<Database> {
	return new Kysely<Database>({
		dialect: new PostgresDialect({ pool: new pg.Pool({ connectionString, max: 10 }) }),
	});
}
// shutdown: await db.destroy()  (ends the pool)
```

## Typing the Database interface

```ts
export interface GenerationsTable {
	id: GeneratedAlways<string>; // bigint identity: never insertable/updatable
	subject_name: string;
	status: Generated<'pending' | 'succeeded' | 'failed'>; // has a default: optional on insert
	twitch_message_id: string | null; // nullable: optional on insert
	months: number | null; // integer -> number
	created_at: ColumnType<Date, Date | string | undefined, never>; // select, insert, update types
}
export interface Database {
	generations: GenerationsTable;
}

export type Generation = Selectable<GenerationsTable>; // row as read
export type NewGeneration = Insertable<GenerationsTable>;
export type GenerationPatch = Updateable<GenerationsTable>;
```

The interface is hand-written and must match the migrations; only tests against a real database check it. Keys are the real column names (snake_case).

## int8 comes back as a string

Confirmed: a `bigint` column and `count(*)` both arrive as JS **strings** (`row.id === '1'`, `typeof count === 'string'`). `integer` is a number, `timestamptz` is a `Date`.

- Type bigint columns as `string` (as above) and keep IDs as strings end to end: JSON, WebSocket cursor, HTTP paging. No precision issue, no parser to configure. Twitch user IDs are `text` anyway.
- Comparing works with a string parameter: `.where('id', '>', cursor)`; Postgres does the numeric comparison. Validate the cursor (`/^\d+$/`) before it reaches the query, otherwise Postgres raises `22P02` (confirmed).
- Never compare two IDs in JS as strings (`'10' < '9'`); order in SQL, or use `BigInt(id)`.
- For counts, cast in SQL: `sql<number>\`count(*)::int\``or`eb.cast<number>(eb.fn.countAll(), 'integer')` (ran).
- Avoid `pg.types.setTypeParser(20, ...)`: it is process-global and makes the types above lie.

## Migrations in code, run at startup

No migration folder scanning (`FileMigrationProvider` needs dynamic imports of `.ts` files); a static record is simpler and typechecked.

```ts
// src/db/migrations/001_init.ts
export const m001_init: Migration = {
	async up(db) {
		// db is Kysely<any> on purpose: migrations must not depend on the current Database type
		await db.schema
			.createTable('generations')
			.addColumn('id', 'bigint', (c) => c.generatedAlwaysAsIdentity().primaryKey())
			.addColumn('subject_name', 'text', (c) => c.notNull())
			.addColumn('status', 'text', (c) =>
				c
					.notNull()
					.defaultTo('pending')
					.check(sql`status in ('pending','succeeded','failed')`),
			)
			.addColumn('twitch_message_id', 'text', (c) => c.unique())
			.addColumn('months', 'integer')
			.addColumn('created_at', 'timestamptz', (c) => c.notNull().defaultTo(sql`now()`))
			.execute();
	},
};

// src/db/migrate.ts
const migrations: Record<string, Migration> = { '001_init': m001_init };
const provider: MigrationProvider = { getMigrations: async () => migrations };

export async function migrate(db: Kysely<any>): Promise<void> {
	const { error, results } = await new Migrator({ db, provider }).migrateToLatest();
	for (const r of results ?? []) log(r.migrationName, r.status); // 'Success' | 'Error' | 'NotExecuted'
	if (error) throw error; // migrateToLatest never throws; it returns the error
}
```

- Migrations run in alphabetical order of the record keys: zero-pad (`001_`, `002_`). Each ticket adds a new key; never edit one that has shipped. By default a new migration that sorts before an already-applied one is an error (`allowUnorderedMigrations: false`), which matters when parallel tickets merge: renumber on merge so new ones sort last.
- Kysely keeps `kysely_migration` and `kysely_migration_lock` tables and takes a lock, so two processes starting at once are safe.
- On Postgres the whole batch runs in one transaction: a failing migration rolls back the batch.
- `generatedAlwaysAsIdentity()` rejects explicit IDs on insert (the import does not need them). `generatedByDefaultAsIdentity()` is the variant that allows them.
- Raw SQL in a migration: `await sql\`create index ...\`.execute(db)`.

## Query snippets (all run)

```ts
// insert, returning the row
const row = await db
	.insertInto('generations')
	.values({ subject_name: 'x', twitch_message_id: 'm1', months: 3 })
	.returningAll()
	.executeTakeFirstOrThrow();

// duplicate delivery as a no-op: undefined means "already there"
const inserted = await db
	.insertInto('generations')
	.values(v)
	.onConflict((oc) => oc.column('twitch_message_id').doNothing())
	.returning('id')
	.executeTakeFirst();

// replay after a cursor
await db
	.selectFrom('generations')
	.selectAll()
	.where('id', '>', cursor)
	.orderBy('id')
	.limit(cap + 1)
	.execute();
```

Transactions: `await db.transaction().execute(async (trx) => { ... })`.

- A plain duplicate insert rejects with the pg error: `err.code === '23505'`, `err.constraint === 'generations_twitch_message_id_key'`.
- An insert skipped by `ON CONFLICT DO NOTHING` (or rolled back) still consumes an identity value: IDs increase but have gaps. Clients must not assume consecutive IDs.
- **Cursor caveat for the WebSocket ticket:** the ID is assigned when the Generation is created (pending), but Generations finish out of order. If 6 succeeds before 5, a client that saw 6 and reconnects with `after=6` never gets 5. "Everything with a larger ID" is only correct if delivery order equals ID order; otherwise the replay needs a separate monotonic completion sequence, or the design must accept the hole. Decide this in the ticket, not in the query.

## Testcontainers with Vitest

One container per test run (globalSetup, main process), one fresh database per test file. Testcontainers maps a random host port and generates container names, so concurrent runs in other worktrees do not collide. Its Ryuk sidecar removes the container even if the run is killed.

```ts
// test/global-setup.ts
import { PostgreSqlContainer } from '@testcontainers/postgresql';
import type { TestProject } from 'vitest/node';

declare module 'vitest' {
	export interface ProvidedContext {
		adminDatabaseUrl: string;
	}
}

export default async function setup(project: TestProject) {
	const container = await new PostgreSqlContainer('postgres:17-alpine').start();
	project.provide('adminDatabaseUrl', container.getConnectionUri());
	return async () => {
		await container.stop();
	};
}
```

```ts
// test/harness.ts
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { inject } from 'vitest';

export async function createTestDb() {
	const adminUrl = inject('adminDatabaseUrl');
	const name = `t_${randomUUID().replaceAll('-', '')}`;
	const admin = new pg.Client({ connectionString: adminUrl });
	await admin.connect();
	await admin.query(`create database ${name}`);
	await admin.end();
	const url = new URL(adminUrl);
	url.pathname = `/${name}`;
	const db = createDb(url.toString());
	await migrate(db);
	return { db, url: url.toString() };
}
```

```ts
// in a test file
let h: Awaited<ReturnType<typeof createTestDb>>;
beforeAll(async () => {
	h = await createTestDb();
});
afterAll(async () => {
	await h.db.destroy();
});
```

- `PostgreSqlContainer` requires the image argument. Defaults: database/user/password all `test`; override with `.withDatabase()`, `.withUsername()`, `.withPassword()`. Started container: `getConnectionUri()`, `getHost()`, `getPort()`, `getDatabase()`.
- globalSetup runs in a different process from the tests: only serialisable values cross, via `project.provide` / `inject`. The `declare module 'vitest'` block types the key.
- The setup function's returned function is the teardown.
- Config: `globalSetup: ['./test/global-setup.ts']`, `hookTimeout` around 60 s (first run pulls the image).
- Per-file database (not per-test): tests in one file share state, so either use distinct IDs per test or create a database per test where it matters (creating one plus migrating the one-table schema took about 200 ms here).
- A "resume after restart" test: build the core twice against the same `h.url` rather than restarting the container.
