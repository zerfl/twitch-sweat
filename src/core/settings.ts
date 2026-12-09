import type { Db } from '../db/database.ts';
import type { Clock } from './ports.ts';

/** Instance-wide settings, kept in the single `settings` row. */
export interface Settings {
	/** Null when no Theme is set. */
	theme(): Promise<string | null>;
	/** Null clears it. */
	setTheme(theme: string | null): Promise<void>;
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
	};
}
