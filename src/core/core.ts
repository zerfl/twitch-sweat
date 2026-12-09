import { sql } from 'kysely';
import type { Logger } from 'pino';
import type { Db } from '../db/database.ts';
import { migrateToLatest } from '../db/migrate.ts';
import type { Ports } from './ports.ts';
import { startProcessRun, type ProcessRun } from './process-runs.ts';

export interface CoreDeps {
	db: Db;
	ports: Ports;
	logger: Logger;
}

export interface Health {
	app: 'up';
	database: 'up' | 'down';
}

/** The application. Driving adapters (HTTP, Twitch, Discord) call into it; it reaches out only through ports. */
export interface Core {
	/** Applies migrations, then starts background work. */
	start(): Promise<void>;
	stop(): Promise<void>;
	health(): Promise<Health>;
}

export function createCore({ db, ports, logger }: CoreDeps): Core {
	let run: ProcessRun | undefined;

	return {
		async start() {
			const applied = await migrateToLatest(db);
			logger.info({ applied }, 'migrations up to date');
			run = await startProcessRun(db, ports.clock, logger);
		},
		async stop() {
			await run?.stop();
			run = undefined;
		},
		async health() {
			const database = await sql`select 1`.execute(db).then(
				() => 'up' as const,
				() => 'down' as const,
			);
			return { app: 'up', database };
		},
	};
}
