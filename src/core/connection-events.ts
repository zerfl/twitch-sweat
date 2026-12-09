import type { Logger } from 'pino';
import type { Db } from '../db/database.ts';
import type { ConnectionEventsTable } from '../db/schema.ts';
import type { Clock } from './ports.ts';

/** A service the bot holds a connection to went up or down. */
export interface ConnectionChange {
	service: ConnectionEventsTable['service'];
	event: ConnectionEventsTable['event'];
	/** Why it dropped, when the SDK says. */
	reason?: string | undefined;
}

/** The record of connection changes. Never rejects, so an adapter can call it from an SDK callback. */
export type RecordConnection = (change: ConnectionChange) => Promise<void>;

export function createConnectionEvents(db: Db, clock: Clock, logger: Logger): RecordConnection {
	return async ({ service, event, reason }) => {
		try {
			await db
				.insertInto('connection_events')
				.values({ service, event, reason: reason ?? null, created_at: clock.now() })
				.execute();
		} catch (err) {
			logger.error({ err, service, event }, 'connection change not recorded');
		}
	};
}
