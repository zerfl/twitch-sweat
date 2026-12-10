import { sql } from 'kysely';
import type { Db } from '../db/database.ts';
import type { Clock } from './ports.ts';
import type { TwitchUser } from './twitch.ts';

export interface People {
	/** Stores the users, or refreshes login, display name and last-seen time of those already known. */
	remember(...users: TwitchUser[]): Promise<void>;
}

/** By Twitch user ID or login. An ID wins over a login made of the same digits; a login passed on goes to its latest holder. */
export async function findPerson(db: Db, idOrLogin: string): Promise<TwitchUser | undefined> {
	return db
		.selectFrom('users')
		.select(['twitch_user_id as id', 'login', 'display_name as displayName'])
		.where((eb) =>
			eb.or([eb('twitch_user_id', '=', idOrLogin), eb(eb.fn('lower', ['login']), '=', idOrLogin.toLowerCase())]),
		)
		.orderBy(sql`twitch_user_id = ${idOrLogin}`, 'desc')
		.orderBy('last_seen_at', 'desc')
		.executeTakeFirst();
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
