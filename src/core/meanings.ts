import { sql, type ExpressionBuilder } from 'kysely';
import type { Db } from '../db/database.ts';
import type { Database } from '../db/schema.ts';
import type { People } from './people.ts';
import type { Clock, TwitchUsers } from './ports.ts';
import type { TwitchUser } from './twitch.ts';

/** Meanings of names, and the rule for what a Meaning is keyed by. */
export interface Meanings {
	/** Sets the Meaning of `name` as typed in chat, replacing any earlier one. */
	set(name: string, meaning: string, setBy: TwitchUser): Promise<void>;
	/** False when `name` had no Meaning. */
	remove(name: string): Promise<boolean>;
	/** The Meaning of `name` as typed in chat. */
	get(name: string): Promise<string | null>;
	/** The Meaning of a name whose account, if any, is already known. */
	find(name: string, account: TwitchUser | null): Promise<string | null>;
}

export interface MeaningsDeps {
	db: Db;
	clock: Clock;
	twitchUsers: TwitchUsers;
	people: People;
}

export function createMeanings({ db, clock, twitchUsers, people }: MeaningsDeps): Meanings {
	const bare = (name: string) => name.trim().replace(/^@/, '');

	// Rows for the account and rows left under the bare name before it was an account.
	const keyedBy = (name: string, account: TwitchUser | null) => (eb: ExpressionBuilder<Database, 'meanings'>) => {
		const byName = eb('name', '=', bare(name).toLowerCase());
		return account ? eb.or([byName, eb('twitch_user_id', '=', account.id)]) : byName;
	};

	const find: Meanings['find'] = async (name, account) => {
		const rows = await db
			.selectFrom('meanings')
			.select(['twitch_user_id', 'meaning'])
			.where(keyedBy(name, account))
			.execute();
		return (rows.find((row) => row.twitch_user_id !== null) ?? rows[0])?.meaning ?? null;
	};

	return {
		find,

		async get(name) {
			return find(name, await twitchUsers.lookupByLogin(bare(name)));
		},

		async set(name, meaning, setBy) {
			const account = await twitchUsers.lookupByLogin(bare(name));
			if (account) await people.remember(account);
			const lowercase = bare(name).toLowerCase();
			const replaced = { meaning, set_by_user_id: setBy.id, set_at: clock.now() };
			// One statement, so two at once cannot collide: the later one wins.
			await db
				.with('leftover', (qb) =>
					// A Meaning set under the bare name before it was an account.
					qb
						.deleteFrom('meanings')
						.where('name', '=', lowercase)
						.where(() => sql<boolean>`${account !== null}`),
				)
				.insertInto('meanings')
				.values({ twitch_user_id: account?.id ?? null, name: account ? null : lowercase, ...replaced })
				.onConflict((oc) => oc.column(account ? 'twitch_user_id' : 'name').doUpdateSet(replaced))
				.execute();
		},

		async remove(name) {
			const account = await twitchUsers.lookupByLogin(bare(name));
			const deleted = await db.deleteFrom('meanings').where(keyedBy(name, account)).returning('id').execute();
			return deleted.length > 0;
		},
	};
}
