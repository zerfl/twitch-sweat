import type { Insertable } from 'kysely';
import type { Logger } from 'pino';
import type { Db } from '../db/database.ts';
import type { SkippedTriggersTable } from '../db/schema.ts';
import type { Clock } from './ports.ts';

export type SkippedTrigger = Omit<Insertable<SkippedTriggersTable>, 'created_at'>;

/** The record of Triggers that produced nothing. */
export interface SkippedTriggers {
	/** A redelivered notice is recorded once. The people named must already be in `users`. Never rejects. */
	record(skipped: SkippedTrigger): Promise<void>;
}

export function createSkippedTriggers(db: Db, clock: Clock, logger: Logger): SkippedTriggers {
	return {
		async record(skipped) {
			try {
				await db
					.insertInto('skipped_triggers')
					.values({ ...skipped, created_at: clock.now() })
					.onConflict((oc) => oc.column('twitch_message_id').doNothing())
					.execute();
			} catch (err) {
				logger.error({ err, skipped }, 'skipped trigger not recorded');
			}
		},
	};
}
