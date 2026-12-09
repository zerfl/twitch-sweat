import { setTimeout as sleep } from 'node:timers/promises';
import { Kysely, PostgresDialect, sql } from 'kysely';
import pg from 'pg';
import type { Logger } from 'pino';
import type { Database } from './schema.ts';

export type Db = Kysely<Database>;

const INT8_OID = 20;

export function createDatabase(connectionString: string): Db {
	const types: pg.CustomTypesConfig = {
		// bigint IDs come back as numbers; they stay far below 2^53.
		getTypeParser: ((oid: number, format?: 'text' | 'binary') =>
			oid === INT8_OID && format !== 'binary'
				? Number
				: pg.types.getTypeParser(oid, format as 'text')) as pg.CustomTypesConfig['getTypeParser'],
	};
	return new Kysely<Database>({
		dialect: new PostgresDialect({ pool: new pg.Pool({ connectionString, types }) }),
	});
}

/** Waits for Postgres to accept queries; in the stack the app may start before it is ready. */
export async function waitForDatabase(db: Db, logger: Logger, attempts = 30, delayMs = 1000): Promise<void> {
	for (let attempt = 1; ; attempt++) {
		try {
			await sql`select 1`.execute(db);
			return;
		} catch (err) {
			if (attempt >= attempts) throw err;
			logger.warn({ err, attempt }, 'database not reachable yet');
			await sleep(delayMs);
		}
	}
}
