import type { Logger } from 'pino';
import type { Db } from '../db/database.ts';
import type { Clock } from './ports.ts';

const HEARTBEAT_INTERVAL_MS = 30_000;

export interface ProcessRun {
	stop(): Promise<void>;
}

/** Records this process in `process_runs`: its start, a periodic heartbeat, and its clean stop. */
export async function startProcessRun(db: Db, clock: Clock, logger: Logger): Promise<ProcessRun> {
	const now = clock.now();
	const { id } = await db
		.insertInto('process_runs')
		.values({ started_at: now, last_heartbeat_at: now })
		.returning('id')
		.executeTakeFirstOrThrow();

	const cancelHeartbeat = clock.every(HEARTBEAT_INTERVAL_MS, async () => {
		try {
			await db.updateTable('process_runs').set({ last_heartbeat_at: clock.now() }).where('id', '=', id).execute();
		} catch (err) {
			logger.error({ err }, 'heartbeat not recorded');
		}
	});

	return {
		async stop() {
			cancelHeartbeat();
			try {
				await db.updateTable('process_runs').set({ stopped_at: clock.now() }).where('id', '=', id).execute();
			} catch (err) {
				logger.error({ err }, 'stop not recorded');
			}
		},
	};
}
