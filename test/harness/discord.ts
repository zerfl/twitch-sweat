import type { Core } from '../../src/core/core.ts';
import type { Discord } from '../../src/core/ports.ts';
import type { DiscordAccount } from '../../src/core/votes.ts';

export const OPERATOR_DISCORD_ID = '900000000000000001';
export const DISCORD_CHANNELS = ['800000000000000001', '800000000000000002'];

export interface FakeDiscord extends Discord {
	/** Messages posted to channels, oldest first. The nth one has the message ID `message-<n>`. */
	posts: { channelId: string; text: string }[];
	/** Reactions the bot placed, oldest first. */
	reactions: { channelId: string; messageId: string; emoji: string }[];
	/** Private messages the bot sent, oldest first. */
	dms: { userId: string; text: string }[];
	/** Makes the next post or private message fail. */
	failNext(error?: Error): void;
	/** Makes the next reaction the bot places fail. */
	failNextReaction(): void;
	/** Makes the next post or private message wait until `release` is called. */
	holdNext(): { release(): void };
}

export function createFakeDiscord(): FakeDiscord {
	const failures: Error[] = [];
	const holds: Promise<void>[] = [];
	const play = async () => {
		await holds.shift();
		const failure = failures.shift();
		if (failure) throw failure;
	};
	let reactionFailures = 0;
	const discord: FakeDiscord = {
		posts: [],
		reactions: [],
		failNextReaction: () => void reactionFailures++,
		dms: [],
		failNext: (error = new Error('discord send failed')) => void failures.push(error),
		holdNext() {
			const { promise, resolve } = Promise.withResolvers<void>();
			holds.push(promise);
			return { release: resolve };
		},
		async post(channelId, text) {
			await play();
			discord.posts.push({ channelId, text });
			return { messageId: `message-${discord.posts.length}` };
		},
		async react(channelId, messageId, emoji) {
			if (reactionFailures > 0) {
				reactionFailures--;
				throw new Error('discord reaction failed');
			}
			discord.reactions.push({ channelId, messageId, emoji });
		},
		async dm(userId, text) {
			await play();
			discord.dms.push({ userId, text });
		},
	};
	return discord;
}

/** A Discord account that is not a bot, named after its ID unless told otherwise. */
export const discordAccount = (id: string, names: Partial<DiscordAccount> = {}): DiscordAccount => ({
	id,
	username: `user${id}`,
	displayName: null,
	nickname: null,
	bot: false,
	...names,
});

/** Plays Discord: delivers private messages and reactions to the core the way the Discord adapter does. */
export interface FakeDiscordClient {
	/** The Discord user `authorId` sends the bot a private message. */
	dm(authorId: string, text: string): Promise<void>;
	/** `user` adds `emoji` to a message in a channel. */
	react(messageId: string, emoji: string, user: DiscordAccount): Promise<void>;
	/** `user` takes their `emoji` off a message again. */
	unreact(messageId: string, emoji: string, user: Pick<DiscordAccount, 'id' | 'bot'>): Promise<void>;
	/** A moderator removes every reaction from a message, or every one of `emoji`. */
	clearReactions(messageId: string, emoji?: string): Promise<void>;
}

export function createFakeDiscordClient(core: () => Core): FakeDiscordClient {
	return {
		dm: (authorId, text) => core().handleDiscordDm({ authorId, text }),
		react: (messageId, emoji, user) => core().handleDiscordReaction({ kind: 'added', messageId, emoji, user }),
		unreact: (messageId, emoji, user) => core().handleDiscordReaction({ kind: 'removed', messageId, emoji, user }),
		clearReactions: (messageId, emoji) =>
			core().handleDiscordReaction({ kind: 'cleared', messageId, emoji: emoji ?? null }),
	};
}
