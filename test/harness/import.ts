import { LOOKUP_BATCH_SIZE, type ImageListing, type TwitchDirectory } from '../../src/core/import/ports.ts';
import { isTwitchLogin } from '../../src/core/twitch.ts';
import type { FakeTwitchUsers } from './twitch.ts';

export interface ListedImage {
	id: string;
	/** ISO 8601. */
	uploaded: string;
	meta?: unknown;
}

export interface FakeImageListing extends ImageListing {
	/** What Cloudflare holds, in the order it lists them. */
	images: ListedImage[];
}

export function createFakeImageListing(...images: ListedImage[]): FakeImageListing {
	const listing: FakeImageListing = {
		images,
		async *list() {
			for (const image of listing.images) yield { id: image.id, uploaded: new Date(image.uploaded), meta: image.meta };
		},
	};
	return listing;
}

export interface FakeTwitchDirectory extends TwitchDirectory {
	/** The logins of each batch that reached Helix, oldest first. */
	batches: string[][];
}

/** Helix's batch lookup over the accounts in `users.known`, refusing what Helix refuses. */
export function createFakeTwitchDirectory(users: FakeTwitchUsers): FakeTwitchDirectory {
	const directory: FakeTwitchDirectory = {
		batches: [],
		async byLogins(logins) {
			if (logins.length > LOOKUP_BATCH_SIZE || !logins.every(isTwitchLogin)) throw new Error('400 Bad Request');
			directory.batches.push(logins);
			// Helix answers in no particular order.
			return users.known.filter((user) => logins.includes(user.login)).reverse();
		},
		async byId(id) {
			return users.known.find((user) => user.id === id) ?? null;
		},
	};
	return directory;
}
