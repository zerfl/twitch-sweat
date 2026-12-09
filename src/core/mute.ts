import type { Db } from '../db/database.ts';
import type { Clock } from './ports.ts';

/** Whether Announcements of subscription-triggered Generations are withheld from Twitch chat. Kept in the single `mute` row. */
export interface Mute {
	isMuted(): Promise<boolean>;
	set(muted: boolean): Promise<void>;
}

export function createMute(db: Db, clock: Clock): Mute {
	return {
		async isMuted() {
			const row = await db.selectFrom('mute').select('muted').executeTakeFirstOrThrow();
			return row.muted;
		},
		async set(muted) {
			await db.updateTable('mute').set({ muted, updated_at: clock.now() }).execute();
		},
	};
}
