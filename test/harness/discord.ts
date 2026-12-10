import type { Core } from '../../src/core/core.ts';
import type { Discord } from '../../src/core/ports.ts';

export const OPERATOR_DISCORD_ID = '900000000000000001';
export const DISCORD_CHANNELS = ['800000000000000001', '800000000000000002'];

export interface FakeDiscord extends Discord {
	/** Messages posted to channels, oldest first. */
	posts: { channelId: string; text: string }[];
	/** Private messages the bot sent, oldest first. */
	dms: { userId: string; text: string }[];
	/** Makes the next post or private message fail. */
	failNext(error?: Error): void;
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
	const discord: FakeDiscord = {
		posts: [],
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
		},
		async dm(userId, text) {
			await play();
			discord.dms.push({ userId, text });
		},
	};
	return discord;
}

/** Plays Discord: delivers private messages to the core the way the Discord adapter does. */
export interface FakeDiscordClient {
	/** The Discord user `authorId` sends the bot a private message. */
	dm(authorId: string, text: string): Promise<void>;
}

export function createFakeDiscordClient(core: () => Core): FakeDiscordClient {
	return { dm: (authorId, text) => core().handleDiscordDm({ authorId, text }) };
}
