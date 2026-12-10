import type { Db } from '../db/database.ts';
import type { Clock } from './ports.ts';
import type { TwitchUser } from './twitch.ts';

/** Someone as far as they are known: an account, or only a name (`id` null). */
export interface Person {
	id: string | null;
	login: string;
}

/** A list of people kept by Twitch user ID: the Opt-outs, or the Banned Gifters. */
export interface PersonList {
	/** True for a listed account whatever its current name, and for a name listed without an account. */
	has(person: Person): Promise<boolean>;
	/** `user` must already be in `users`. False when they were listed before. */
	add(user: TwitchUser, addedBy: TwitchUser): Promise<boolean>;
	/** Lists a name that is no Twitch account; it applies to whoever carries that login. False when it was listed before. */
	addName(login: string, addedBy: TwitchUser): Promise<boolean>;
	/** Without an ID, also removes the listed account last seen under that name. False when nothing was listed. */
	remove(person: Person): Promise<boolean>;
}

export function createPersonList(db: Db, clock: Clock, table: 'opt_outs' | 'banned_gifters'): PersonList {
	return {
		async has({ id, login }) {
			const row = await db
				.selectFrom(table)
				.select('id')
				.where((eb) => eb.or([eb('twitch_user_id', '=', id), eb('login', '=', login.toLowerCase())]))
				.executeTakeFirst();
			return row !== undefined;
		},

		async add(user, addedBy) {
			const inserted = await db
				.insertInto(table)
				.values({
					twitch_user_id: user.id,
					added_by: 'twitch_user',
					added_by_user_id: addedBy.id,
					added_at: clock.now(),
				})
				.onConflict((oc) => oc.column('twitch_user_id').doNothing())
				.returning('id')
				.executeTakeFirst();
			return inserted !== undefined;
		},

		async addName(login, addedBy) {
			const inserted = await db
				.insertInto(table)
				.values({
					login: login.toLowerCase(),
					added_by: 'twitch_user',
					added_by_user_id: addedBy.id,
					added_at: clock.now(),
				})
				.onConflict((oc) => oc.column('login').doNothing())
				.returning('id')
				.executeTakeFirst();
			return inserted !== undefined;
		},

		async remove({ id, login }) {
			const name = login.toLowerCase();
			const deleted = await db
				.deleteFrom(table)
				.where((eb) =>
					eb.or([
						eb('login', '=', name),
						id !== null
							? eb('twitch_user_id', '=', id)
							: eb(
									'twitch_user_id',
									'in',
									eb.selectFrom('users').select('users.twitch_user_id').where('users.login', '=', name),
								),
					]),
				)
				.returning('id')
				.execute();
			return deleted.length > 0;
		},
	};
}
