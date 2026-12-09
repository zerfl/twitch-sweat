import type { Db } from '../db/database.ts';
import type { People } from './people.ts';
import type { Clock, TwitchUsers } from './ports.ts';
import type { TwitchUser } from './twitch.ts';

/** Who is asking for a change: someone in Twitch chat, or the Operator over Discord. */
export type Actor = { kind: 'twitch_user'; user: TwitchUser } | { kind: 'operator' };

export type AddResult =
	{ outcome: 'added' | 'already_admin'; user: TwitchUser } | { outcome: 'unknown_user' | 'not_allowed' };

export type RemoveResult =
	| { outcome: 'removed' | 'not_admin' | 'is_broadcaster'; user: TwitchUser }
	| { outcome: 'unknown_user' | 'not_allowed' };

/** The Bot Admin list and every rule about who may change it. */
export interface BotAdmins {
	isBotAdmin(userId: string): Promise<boolean>;
	/** Makes the account currently named `name` a Bot Admin. Any Bot Admin or the Operator may. */
	add(actor: Actor, name: string): Promise<AddResult>;
	/** Only the Broadcaster or the Operator may, and never on the Broadcaster. */
	remove(actor: Actor, name: string): Promise<RemoveResult>;
}

export interface BotAdminsDeps {
	db: Db;
	clock: Clock;
	twitchUsers: TwitchUsers;
	people: People;
	broadcasterId: string;
}

export function createBotAdmins({ db, clock, twitchUsers, people, broadcasterId }: BotAdminsDeps): BotAdmins {
	const hasRow = async (userId: string) =>
		(await db
			.selectFrom('bot_admins')
			.select('twitch_user_id')
			.where('twitch_user_id', '=', userId)
			.executeTakeFirst()) !== undefined;

	const isBotAdmin = async (userId: string) => userId === broadcasterId || (await hasRow(userId));

	const isBroadcaster = (actor: Actor) => actor.kind === 'twitch_user' && actor.user.id === broadcasterId;

	const login = (name: string) => name.trim().replace(/^@/, '').toLowerCase();

	// A Bot Admin whose account no longer resolves is still removable by the name they were last seen under.
	const adminLastSeenAs = async (name: string): Promise<TwitchUser | undefined> => {
		const row = await db
			.selectFrom('bot_admins')
			.innerJoin('users', 'users.twitch_user_id', 'bot_admins.twitch_user_id')
			.select(['users.twitch_user_id as id', 'users.login', 'users.display_name as displayName'])
			.where('users.login', '=', name)
			.executeTakeFirst();
		return row;
	};

	return {
		isBotAdmin,

		async add(actor, name) {
			if (actor.kind === 'twitch_user' && !(await isBotAdmin(actor.user.id))) return { outcome: 'not_allowed' };
			const user = await twitchUsers.lookupByLogin(login(name));
			if (!user) return { outcome: 'unknown_user' };
			if (user.id === broadcasterId) return { outcome: 'already_admin', user };

			await people.remember(user);
			const inserted = await db
				.insertInto('bot_admins')
				.values({
					twitch_user_id: user.id,
					added_by: actor.kind,
					added_by_user_id: actor.kind === 'twitch_user' ? actor.user.id : null,
					added_at: clock.now(),
				})
				.onConflict((oc) => oc.column('twitch_user_id').doNothing())
				.returning('twitch_user_id')
				.executeTakeFirst();
			return { outcome: inserted ? 'added' : 'already_admin', user };
		},

		async remove(actor, name) {
			if (actor.kind === 'twitch_user' && !isBroadcaster(actor)) return { outcome: 'not_allowed' };
			const user = (await twitchUsers.lookupByLogin(login(name))) ?? (await adminLastSeenAs(login(name)));
			if (!user) return { outcome: 'unknown_user' };
			if (user.id === broadcasterId) return { outcome: 'is_broadcaster', user };

			const deleted = await db
				.deleteFrom('bot_admins')
				.where('twitch_user_id', '=', user.id)
				.returning('twitch_user_id')
				.executeTakeFirst();
			return { outcome: deleted ? 'removed' : 'not_admin', user };
		},
	};
}
