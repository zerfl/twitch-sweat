import { randomBytes } from 'node:crypto';
import pg from 'pg';
import { inject } from 'vitest';

export const TEMPLATE_DATABASE = 'test_template';

async function createDatabaseFrom(template: string | undefined): Promise<string> {
	const adminUrl = inject('postgresUrl');
	const name = `test_${randomBytes(8).toString('hex')}`;
	const admin = new pg.Client({ connectionString: adminUrl });
	await admin.connect();
	try {
		await admin.query(`CREATE DATABASE ${name}${template ? ` TEMPLATE ${template}` : ''}`);
	} finally {
		await admin.end();
	}
	const url = new URL(adminUrl);
	url.pathname = `/${name}`;
	return url.toString();
}

/** Creates an empty database in the shared test container and returns its connection URL. */
export function createEmptyDatabase(): Promise<string> {
	return createDatabaseFrom(undefined);
}

/** Creates a database with every migration already applied and returns its connection URL. */
export function createMigratedDatabase(): Promise<string> {
	return createDatabaseFrom(TEMPLATE_DATABASE);
}
