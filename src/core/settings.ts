import type { Db } from '../db/database.ts';
import type { Clock } from './ports.ts';

/** Instance-wide settings, kept in the single `settings` row. */
export interface Settings {
	/** Null when no Theme is set. */
	theme(): Promise<string | null>;
	/** Null clears it. */
	setTheme(theme: string | null): Promise<void>;
	/** Whether Announcements of subscription-triggered Generations are withheld from Twitch chat. */
	muted(): Promise<boolean>;
	setMuted(muted: boolean): Promise<void>;
}

export function createSettings(db: Db, clock: Clock): Settings {
	return {
		async theme() {
			const row = await db.selectFrom('settings').select('theme').executeTakeFirstOrThrow();
			return row.theme;
		},
		async setTheme(theme) {
			await db.updateTable('settings').set({ theme, theme_updated_at: clock.now() }).execute();
		},
		async muted() {
			const row = await db.selectFrom('settings').select('muted').executeTakeFirstOrThrow();
			return row.muted;
		},
		async setMuted(muted) {
			await db.updateTable('settings').set({ muted, muted_updated_at: clock.now() }).execute();
		},
	};
}
