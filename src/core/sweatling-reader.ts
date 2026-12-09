import { sql } from 'kysely';
import type { Db } from '../db/database.ts';
import type { ImageHost } from './ports.ts';
import { sweatlingRows, toSweatling, type Sweatling } from './sweatling.ts';

export interface PageRequest {
	limit: number;
	/** `nextCursor` of the previous page; null for the newest. */
	before: number | null;
}

/** Newest first. */
export interface SweatlingPage {
	sweatlings: Sweatling[];
	/** Pass as `before` for the next older page; null when there is none. */
	nextCursor: number | null;
}

/** Read access to finished Sweatlings for clients. Failed and pending Generations are never returned. */
export interface SweatlingReader {
	byId(generationId: number): Promise<Sweatling | null>;
	recent(page: PageRequest): Promise<SweatlingPage>;
	/**
	 * Sweatlings whose Recipient is the person with that Twitch user ID or current login, plus those made
	 * for that name when it was no Twitch account. Empty for someone unknown.
	 */
	forPerson(idOrLogin: string, page: PageRequest): Promise<SweatlingPage>;
}

export function createSweatlingReader(db: Db, imageHost: ImageHost): SweatlingReader {
	const page = async (rows: ReturnType<typeof sweatlingRows>, { limit, before }: PageRequest) => {
		const found = await rows
			.$if(before !== null, (q) => q.where('g.delivery_seq', '<', before))
			.orderBy('g.delivery_seq', 'desc')
			.limit(limit + 1)
			.execute();
		const sweatlings = found.slice(0, limit).map((row) => toSweatling(row, imageHost));
		return { sweatlings, nextCursor: found.length > limit ? sweatlings.at(-1)!.deliverySeq : null };
	};

	return {
		async byId(generationId) {
			const row = await sweatlingRows(db).where('g.id', '=', generationId).executeTakeFirst();
			return row ? toSweatling(row, imageHost) : null;
		},
		recent: (request) => page(sweatlingRows(db), request),
		async forPerson(idOrLogin, request) {
			const name = idOrLogin.toLowerCase();
			const person = await db
				.selectFrom('users')
				.select('twitch_user_id')
				.where((eb) => eb.or([eb('twitch_user_id', '=', idOrLogin), eb(eb.fn('lower', ['login']), '=', name)]))
				// An ID wins over a login made of the same digits; a login passed on wins for its latest holder.
				.orderBy(sql`twitch_user_id = ${idOrLogin}`, 'desc')
				.orderBy('last_seen_at', 'desc')
				.executeTakeFirst();
			const rows = sweatlingRows(db).where((eb) => {
				const nameOnly = eb.and([
					eb('g.recipient_user_id', 'is', null),
					eb(eb.fn('lower', ['g.subject_name']), '=', name),
				]);
				return person ? eb.or([eb('g.recipient_user_id', '=', person.twitch_user_id), nameOnly]) : nameOnly;
			});
			return page(rows, request);
		},
	};
}
