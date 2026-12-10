import type { TwitchUser } from '../twitch.ts';

/** An image on the image host, as its listing reports it. */
export interface HostedImage {
	id: string;
	uploaded: Date;
	/** Whatever was stored with the image; not trusted to have any shape. */
	meta: unknown;
}

export interface ImageListing {
	/** Every image on the host, in any order. */
	list(): AsyncIterable<HostedImage>;
}

/** Most logins Helix takes in one call. */
export const LOOKUP_BATCH_SIZE = 100;

export interface TwitchDirectory {
	/**
	 * Accounts currently holding the logins; those without one are absent. One Helix call: at most
	 * `LOOKUP_BATCH_SIZE` logins, all well-formed, or the whole call fails.
	 */
	byLogins(logins: string[]): Promise<TwitchUser[]>;
	byId(id: string): Promise<TwitchUser | null>;
}
