import type { Db } from '../db/database.ts';
import type { Clock } from './ports.ts';
import type { TwitchUser } from './twitch.ts';

export interface People {
	/** Stores the users, or refreshes login, display name and last-seen time of those already known. */
	remember(...users: TwitchUser[]): Promise<void>;
}

export function createPeople(db: Db, clock: Clock): People {
	return {
		async remember(...users) {
			if (users.length === 0) return;
			const now = clock.now();
			await db
				.insertInto('users')
				.values(
					users.map((user) => ({
						twitch_user_id: user.id,
						login: user.login,
						display_name: user.displayName,
						first_seen_at: now,
						last_seen_at: now,
					})),
				)
				.onConflict((oc) =>
					oc.column('twitch_user_id').doUpdateSet((eb) => ({
						login: eb.ref('excluded.login'),
						display_name: eb.ref('excluded.display_name'),
						last_seen_at: eb.ref('excluded.last_seen_at'),
					})),
				)
				.execute();
		},
	};
}
