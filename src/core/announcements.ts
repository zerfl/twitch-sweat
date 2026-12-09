import type { Db } from '../db/database.ts';
import type { AnnouncementsTable } from '../db/schema.ts';
import type { Clock } from './ports.ts';

export type AnnouncementDestination = AnnouncementsTable['destination'];
export type AnnouncementStatus = AnnouncementsTable['status'];

/** What became of each Announcement: one row per attempt to tell one destination about a Generation. */
export interface Announcements {
	record(generationId: number, destination: AnnouncementDestination, status: AnnouncementStatus): Promise<void>;
}

export function createAnnouncements(db: Db, clock: Clock): Announcements {
	return {
		async record(generationId, destination, status) {
			await db
				.insertInto('announcements')
				.values({ generation_id: generationId, destination, status, created_at: clock.now() })
				.execute();
		},
	};
}
