import type { Db } from '../db/database.ts';
import type { ImageHost } from './ports.ts';
import { sweatlingRows, toSweatling, type Sweatling } from './sweatling.ts';

export type FeedMessage =
	/** `seq` is the delivery sequence: the cursor to reconnect with. Imported Sweatlings (0 and below) are never sent. */
	| { type: 'sweatling'; seq: number; sweatling: Sweatling }
	/** More than `replayLimit` Sweatlings were missed; none are replayed. */
	| { type: 'too_far_behind'; replayLimit: number }
	/** Catching up is over: every Sweatling after `seq` will arrive on this connection. */
	| { type: 'live'; seq: number };

export interface Follower {
	/** Resolves once the `live` message is sent; rejects when the replay could not be read. */
	caughtUp: Promise<void>;
	stop(): void;
}

export interface SweatlingFeed {
	/**
	 * Sends what succeeded after delivery sequence `after` (nothing when null), then `live`, then each Sweatling as it
	 * succeeds, in delivery sequence order, each exactly once.
	 */
	follow(after: number | null, send: (message: FeedMessage) => void): Follower;
	/** Call when a Generation has succeeded. Resolves once followers have been sent it. */
	push(): Promise<void>;
}

export interface SweatlingFeedDeps {
	db: Db;
	imageHost: ImageHost;
	/** Most Sweatlings replayed to one follower. */
	replayLimit: number;
}

export function createSweatlingFeed({ db, imageHost, replayLimit }: SweatlingFeedDeps): SweatlingFeed {
	/** `position` is the last delivery sequence the follower was sent or told to start from. */
	const followers = new Set<{ position: number; send: (message: FeedMessage) => void }>();

	// Replays and pushes run one at a time, so a follower joins strictly between two pushes.
	let turn: Promise<unknown> = Promise.resolve();
	const inTurn = <T>(task: () => Promise<T>): Promise<T> => {
		const done = turn.then(task);
		turn = done.catch(() => {});
		return done;
	};

	// Both read the database rather than trust the order successes are reported in: delivery sequence order is
	// only guaranteed among committed rows.
	const succeededAfter = async (seq: number, limit?: number) => {
		let query = sweatlingRows(db).where('g.delivery_seq', '>', seq).orderBy('g.delivery_seq');
		if (limit !== undefined) query = query.limit(limit);
		const rows = await query.execute();
		return rows.map((row) => {
			const sweatling = toSweatling(row, imageHost);
			return { type: 'sweatling' as const, seq: sweatling.deliverySeq, sweatling };
		});
	};

	const latestSeq = async () => {
		const row = await db
			.selectFrom('generations')
			.select((eb) => eb.fn.max('delivery_seq').as('seq'))
			.executeTakeFirstOrThrow();
		// Imported Sweatlings are numbered from 0 downwards.
		return Math.max(row.seq ?? 0, 0);
	};

	return {
		follow(after, send) {
			const follower = { position: 0, send };
			let stopped = false;
			const caughtUp = inTurn(async () => {
				if (stopped) return;
				const missed = after === null ? [] : await succeededAfter(Math.max(after, 0), replayLimit + 1);
				if (missed.length > replayLimit) {
					send({ type: 'too_far_behind', replayLimit });
					follower.position = await latestSeq();
				} else if (missed.length > 0) {
					for (const message of missed) send(message);
					follower.position = missed.at(-1)!.seq;
				} else {
					// Never past the cursor: a Sweatling recorded since the read above is still to come, by a push.
					// Lower only for a cursor ahead of the database, which starts from what exists.
					follower.position = Math.min(after ?? Infinity, await latestSeq());
				}
				if (stopped) return;
				send({ type: 'live', seq: follower.position });
				followers.add(follower);
			});
			return {
				caughtUp,
				stop() {
					stopped = true;
					followers.delete(follower);
				},
			};
		},
		push: () =>
			inTurn(async () => {
				if (followers.size === 0) return;
				const oldest = Math.min(...[...followers].map((follower) => follower.position));
				for (const message of await succeededAfter(oldest)) {
					for (const follower of followers) {
						if (message.seq <= follower.position) continue;
						follower.send(message);
						follower.position = message.seq;
					}
				}
			}),
	};
}
