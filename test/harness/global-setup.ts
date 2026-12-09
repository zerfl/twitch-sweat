import { PostgreSqlContainer } from '@testcontainers/postgresql';
import pg from 'pg';
import type { TestProject } from 'vitest/node';
import { createDatabase } from '../../src/db/database.ts';
import { migrateToLatest } from '../../src/db/migrate.ts';
import { TEMPLATE_DATABASE } from './postgres.ts';

declare module 'vitest' {
	export interface ProvidedContext {
		postgresUrl: string;
	}
}

// One throwaway Postgres per test run: no durability, data in memory.
// Migrations run once, into a template that every bootApp() copies.
export default async function setup(project: TestProject) {
	const container = await new PostgreSqlContainer('postgres:17-alpine')
		.withTmpFs({ '/var/lib/postgresql/data': 'rw' })
		.withCommand(['postgres', '-c', 'fsync=off', '-c', 'synchronous_commit=off', '-c', 'full_page_writes=off'])
		.start();
	const adminUrl = container.getConnectionUri();

	const admin = new pg.Client({ connectionString: adminUrl });
	await admin.connect();
	try {
		await admin.query(`CREATE DATABASE ${TEMPLATE_DATABASE}`);
	} finally {
		await admin.end();
	}
	const templateUrl = new URL(adminUrl);
	templateUrl.pathname = `/${TEMPLATE_DATABASE}`;
	const template = createDatabase(templateUrl.toString());
	try {
		await migrateToLatest(template);
	} finally {
		// A template with open connections cannot be copied.
		await template.destroy();
	}

	project.provide('postgresUrl', adminUrl);
	return async () => {
		await container.stop();
	};
}
