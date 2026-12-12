import type { Logger } from 'pino';
import type { Db } from '../db/database.ts';
import type { AnnouncementsTable } from '../db/schema.ts';
import type { FinishedGeneration } from './generation/service.ts';
import type { Clock } from './ports.ts';

export type AnnouncementDestination = AnnouncementsTable['destination'];
export type AnnouncementStatus = AnnouncementsTable['status'];

/** What became of each Announcement: one row per attempt to tell one destination about a Generation. */
export interface Announcements {
	/** Never rejects: a lost row must not cost anyone their Announcement. `discord` names the channel and the message posted there, if one was. */
	record(
		generation: Pick<FinishedGeneration, 'id' | 'subjectName'>,
		destination: AnnouncementDestination,
		status: AnnouncementStatus,
		discord?: { channelId: string; messageId: string | null },
	): Promise<void>;
	/** Which of these Generations have a row for `destination`. */
	recordedFor(generationIds: number[], destination: AnnouncementDestination): Promise<Set<number>>;
}

export function createAnnouncements(db: Db, clock: Clock, logger: Logger): Announcements {
	return {
		async record({ id: generationId, subjectName }, destination, status, discord) {
			logger[status === 'failed' ? 'warn' : 'info'](
				{ generationId, subjectName, destination, status, ...discord },
				'announced',
			);
			try {
				await db
					.insertInto('announcements')
					.values({
						generation_id: generationId,
						destination,
						channel_id: discord?.channelId ?? null,
						message_id: discord?.messageId ?? null,
						status,
						created_at: clock.now(),
					})
					.execute();
			} catch (err) {
				logger.error({ err, generationId, destination, status }, 'announcement not recorded');
			}
		},
		async recordedFor(generationIds, destination) {
			if (generationIds.length === 0) return new Set();
			const rows = await db
				.selectFrom('announcements')
				.select('generation_id')
				.distinct()
				.where('destination', '=', destination)
				.where('generation_id', 'in', generationIds)
				.execute();
			return new Set(rows.map((row) => row.generation_id));
		},
	};
}
