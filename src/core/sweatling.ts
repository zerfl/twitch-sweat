import type { Db } from '../db/database.ts';
import type { ImageHost } from './ports.ts';
import type { TwitchUser } from './twitch.ts';

/** A Sweatling as clients receive it, over HTTP and the WebSocket alike. */
export interface Sweatling {
	/** Generation ID. */
	id: number;
	/** Order of success: the cursor for "recent" paging and WebSocket replay. 0 and below for imported Sweatlings, by upload time. */
	deliverySeq: number;
	imageUrl: string;
	subjectName: string;
	/** Null when the Subject Name is not a known Twitch account. */
	recipient: TwitchUser | null;
	triggerKind: string;
	theme: string | null;
	/** Style keyword. Null for imported Sweatlings without one. */
	style: string | null;
	/** ISO 8601. */
	completedAt: string;
}

/** Succeeded Generations with their Recipient; add `where`, `orderBy` and `limit` on `g.*`. */
export const sweatlingRows = (db: Db) =>
	db
		.selectFrom('generations as g')
		.leftJoin('users as u', 'u.twitch_user_id', 'g.recipient_user_id')
		.where('g.status', '=', 'succeeded')
		.where('g.delivery_seq', 'is not', null)
		.where('g.image_id', 'is not', null)
		.select([
			'g.id',
			'g.delivery_seq',
			'g.image_id',
			'g.subject_name',
			'g.recipient_user_id',
			'g.trigger_kind',
			'g.theme',
			'g.style',
			'g.created_at',
			'g.completed_at',
			'u.login',
			'u.display_name',
		]);

export type SweatlingRow = Awaited<ReturnType<ReturnType<typeof sweatlingRows>['execute']>>[number];

export function toSweatling(row: SweatlingRow, imageHost: ImageHost): Sweatling {
	return {
		id: row.id,
		deliverySeq: row.delivery_seq!,
		imageUrl: imageHost.url(row.image_id!),
		subjectName: row.subject_name,
		recipient:
			row.recipient_user_id === null
				? null
				: { id: row.recipient_user_id, login: row.login!, displayName: row.display_name! },
		triggerKind: row.trigger_kind,
		theme: row.theme,
		style: row.style,
		completedAt: (row.completed_at ?? row.created_at).toISOString(),
	};
}
