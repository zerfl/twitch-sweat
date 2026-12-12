import type { Logger } from 'pino';
import type { Db } from '../db/database.ts';
import type { VoteEventsTable } from '../db/schema.ts';
import type { Clock } from './ports.ts';

/** The thumbs a Vote is cast with. The bot places both on every Sweatling it announces on Discord. */
export const VOTE_EMOJI = { up: '👍', down: '👎' } as const;

/** A Discord account as Discord describes it when it reacts. */
export interface DiscordAccount {
	id: string;
	/** The unique account name. */
	username: string;
	/** The name the account shows everywhere; null when none is set. */
	displayName: string | null;
	/** The name set for the server the reaction was made in; null when none is set. */
	nickname: string | null;
	bot: boolean;
}

/** What happened to the reactions of a message, as plain data. The Discord adapter builds these. */
export type DiscordReaction =
	| { kind: 'added'; messageId: string; emoji: string; user: DiscordAccount }
	/** Discord names only the account when a reaction is taken back. */
	| { kind: 'removed'; messageId: string; emoji: string; user: Pick<DiscordAccount, 'id' | 'bot'> }
	/** A moderator removed every reaction, or every one of `emoji`. */
	| { kind: 'cleared'; messageId: string; emoji: string | null };

export interface Votes {
	/** Records what a reaction means for the Votes on a Sweatling. Reactions on anything else are ignored. */
	handleReaction(reaction: DiscordReaction): Promise<void>;
}

type Direction = VoteEventsTable['direction'];

// A thumb in a skin tone is a different emoji to Discord, with its own count, and is not a Vote.
const directionOf = (emoji: string): Direction | undefined => {
	if (emoji === VOTE_EMOJI.up) return 'up';
	if (emoji === VOTE_EMOJI.down) return 'down';
	return undefined;
};

/**
 * Votes on Sweatlings, kept as the history of every one cast and withdrawn. Reactions made while the bot was not
 * connected never arrive, so the history can hold a Vote that was really taken back, and a withdrawal with no cast.
 */
export function createVotes(db: Db, clock: Clock, logger: Logger): Votes {
	const sweatlingOf = async (messageId: string) => {
		const row = await db
			.selectFrom('announcements')
			.select('generation_id')
			.where('destination', '=', 'discord')
			.where('message_id', '=', messageId)
			.executeTakeFirst();
		return row?.generation_id;
	};

	const remember = async ({ id, username, displayName, nickname }: DiscordAccount) => {
		const names = { username, display_name: displayName, server_nickname: nickname, last_seen_at: clock.now() };
		await db
			.insertInto('discord_users')
			.values({ discord_user_id: id, first_seen_at: names.last_seen_at, ...names })
			.onConflict((conflict) => conflict.column('discord_user_id').doUpdateSet(names))
			.execute();
	};

	/** Who holds a Vote on this message according to the history, per direction. */
	const standing = async (messageId: string) => {
		const latest = await db
			.selectFrom('vote_events')
			.distinctOn(['discord_user_id', 'direction'])
			.select(['discord_user_id', 'direction', 'event'])
			.where('message_id', '=', messageId)
			.orderBy('discord_user_id')
			.orderBy('direction')
			.orderBy('id', 'desc')
			.execute();
		return latest.filter((row) => row.event === 'cast');
	};

	return {
		async handleReaction(reaction) {
			const { messageId, emoji } = reaction;
			const direction = emoji === null ? undefined : directionOf(emoji);
			if (emoji !== null && !direction) return;
			const generationId = await sweatlingOf(messageId);
			if (generationId === undefined) return;

			const append = async (what: VoteEventsTable['event'], votes: { accountId: string; direction: Direction }[]) => {
				logger.info({ generationId, messageId, votes }, `votes ${what}`);
				if (votes.length === 0) return;
				const at = clock.now();
				await db
					.insertInto('vote_events')
					.values(
						votes.map((vote) => ({
							generation_id: generationId,
							discord_user_id: vote.accountId,
							direction: vote.direction,
							event: what,
							message_id: messageId,
							created_at: at,
						})),
					)
					.execute();
			};

			if (reaction.kind === 'cleared' || !direction) {
				const votes = (await standing(messageId)).filter((vote) => !direction || vote.direction === direction);
				await append(
					'withdrawn',
					votes.map((vote) => ({ accountId: vote.discord_user_id, direction: vote.direction })),
				);
				return;
			}
			if (reaction.user.bot) return;
			if (reaction.kind === 'added') await remember(reaction.user);
			await append(reaction.kind === 'added' ? 'cast' : 'withdrawn', [{ accountId: reaction.user.id, direction }]);
		},
	};
}
