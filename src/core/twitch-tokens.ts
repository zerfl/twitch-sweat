import type { Db } from '../db/database.ts';
import type { Clock } from './ports.ts';

/** The bot's user token, in the shape Twitch auth libraries persist. */
export interface TwitchToken {
	accessToken: string;
	refreshToken: string | null;
	scope: string[];
	/** Seconds. */
	expiresIn: number | null;
	/** Epoch milliseconds. */
	obtainmentTimestamp: number;
}

export interface TwitchTokenSeed {
	accessToken: string;
	refreshToken: string;
}

export interface TwitchTokenStore {
	/** Returns the stored token. If none is stored yet, stores `seed` first, marked as expired so its first use refreshes it. */
	load(seed: TwitchTokenSeed): Promise<TwitchToken>;
	/** Replaces the stored token. */
	save(token: TwitchToken): Promise<void>;
}

export function createTwitchTokenStore(db: Db, clock: Clock): TwitchTokenStore {
	const row = (token: TwitchToken) => ({
		access_token: token.accessToken,
		refresh_token: token.refreshToken,
		scope: token.scope,
		expires_in: token.expiresIn,
		obtainment_timestamp: token.obtainmentTimestamp,
		updated_at: clock.now(),
	});

	return {
		async load(seed) {
			await db
				.insertInto('twitch_tokens')
				.values(row({ ...seed, scope: [], expiresIn: 0, obtainmentTimestamp: 0 }))
				.onConflict((oc) => oc.doNothing())
				.execute();
			const stored = await db.selectFrom('twitch_tokens').selectAll().executeTakeFirstOrThrow();
			return {
				accessToken: stored.access_token,
				refreshToken: stored.refresh_token,
				scope: stored.scope,
				expiresIn: stored.expires_in,
				obtainmentTimestamp: stored.obtainment_timestamp,
			};
		},
		async save(token) {
			const values = row(token);
			await db
				.insertInto('twitch_tokens')
				.values(values)
				.onConflict((oc) => oc.column('singleton').doUpdateSet(values))
				.execute();
		},
	};
}
