import {
	ActivityType,
	Client,
	Events,
	GatewayDispatchEvents,
	GatewayIntentBits,
	Partials,
	type GatewayDispatchPayload,
} from 'discord.js';
import type { Logger } from 'pino';
import type { Core } from '../core/core.ts';
import type { Discord } from '../core/ports.ts';
import type { DiscordReaction } from '../core/votes.ts';

const MAX_MESSAGE_LENGTH = 2000;
const LOGIN_RETRY_MS = 30_000;

export interface DiscordAdapterOptions {
	token: string;
	/** Checked once connected, so a wrong ID shows in the log at startup. */
	channelIds: string[];
	logger: Logger;
}

export interface DiscordAdapter {
	/** The Discord sender port. Sends are rejected while not connected. */
	discord: Discord;
	/** Connects in the background and delivers private messages to `core`. Never rejects: a failed login is retried. */
	start(core: Core): void;
	stop(): Promise<void>;
}

/**
 * A reaction change as the core takes it, or nothing for any other gateway event. Read from the raw event because
 * discord.js only reports reactions on messages it has cached, which after a restart is none of them.
 */
function toReaction(packet: GatewayDispatchPayload, client: Client): DiscordReaction | undefined {
	const isBot = (userId: string) => userId === client.user?.id || client.users.cache.get(userId)?.bot === true;
	switch (packet.t) {
		case GatewayDispatchEvents.MessageReactionAdd: {
			const { message_id: messageId, emoji, member, user_id: id } = packet.d;
			// No member: the reaction was not made in a server.
			if (!emoji.name || !member) return undefined;
			const { user, nick } = member;
			return {
				kind: 'added',
				messageId,
				emoji: emoji.name,
				user: {
					id,
					username: user.username,
					displayName: user.global_name,
					nickname: nick ?? null,
					bot: user.bot === true || isBot(id),
				},
			};
		}
		case GatewayDispatchEvents.MessageReactionRemove: {
			const { message_id: messageId, emoji, user_id: userId } = packet.d;
			if (!emoji.name) return undefined;
			return { kind: 'removed', messageId, emoji: emoji.name, user: { id: userId, bot: isBot(userId) } };
		}
		case GatewayDispatchEvents.MessageReactionRemoveAll:
			return { kind: 'cleared', messageId: packet.d.message_id, emoji: null };
		case GatewayDispatchEvents.MessageReactionRemoveEmoji:
			if (!packet.d.emoji.name) return undefined;
			return { kind: 'cleared', messageId: packet.d.message_id, emoji: packet.d.emoji.name };
		default:
			return undefined;
	}
}

/** The bot's Discord connection, and the only file that imports discord.js. */
export function createDiscordAdapter({ token, channelIds, logger }: DiscordAdapterOptions): DiscordAdapter {
	let connected: Client<true> | undefined;
	let current: Client | undefined;
	let retry: NodeJS.Timeout | undefined;
	let stopped = false;

	const content = (text: string) => [...text].slice(0, MAX_MESSAGE_LENGTH).join('');

	const ready = () => {
		if (!connected) throw new Error('Discord is not connected');
		return connected;
	};

	const sendableChannel = async (client: Client<true>, channelId: string) => {
		const channel = await client.channels.fetch(channelId);
		if (!channel?.isSendable()) throw new Error(`Discord channel ${channelId} cannot be written to`);
		return channel;
	};

	const connect = async (core: Core) => {
		const client = new Client({
			intents: [GatewayIntentBits.Guilds, GatewayIntentBits.DirectMessages, GatewayIntentBits.GuildMessageReactions],
			// Without it discord.js drops private messages: DM channels are not cached.
			partials: [Partials.Channel],
			presence: {
				activities: [{ name: 'ImageGenerations', state: '🖼️ generating images', type: ActivityType.Custom }],
				status: 'online',
			},
		});
		current = client;

		client.on(Events.MessageCreate, (message) => {
			if (message.author.bot || message.inGuild()) return;
			core
				.handleDiscordDm({ authorId: message.author.id, text: message.content })
				.catch((err) => logger.error({ err }, 'discord private message not handled'));
		});
		client.on(Events.Raw, (packet: GatewayDispatchPayload) => {
			const reaction = toReaction(packet, client);
			if (!reaction) return;
			core.handleDiscordReaction(reaction).catch((err) => logger.error({ err }, 'discord reaction not handled'));
		});
		// An unhandled 'error' event would crash the process.
		client.on(Events.Error, (err) => logger.error({ err }, 'discord client error'));
		const up = () => {
			logger.info('discord connected');
			void core.recordConnection({ service: 'discord', event: 'connected' });
		};
		// The first one comes before `ClientReady`, which reports the connection once messages can be sent.
		client.on(Events.ShardReady, () => {
			if (connected) up();
		});
		client.on(Events.ShardResume, () => {
			logger.info('discord reconnected');
			void core.recordConnection({ service: 'discord', event: 'connected' });
		});
		// discord.js reports a drop it will recover from as reconnecting, and only a final one as a disconnect.
		client.on(Events.ShardReconnecting, () => {
			logger.warn('discord reconnecting');
			void core.recordConnection({ service: 'discord', event: 'disconnected', reason: 'reconnecting' });
		});
		client.on(Events.ShardDisconnect, (event) => {
			logger.warn({ code: event.code }, 'discord disconnected');
			void core.recordConnection({ service: 'discord', event: 'disconnected', reason: `close code ${event.code}` });
		});
		client.on(Events.ShardError, (err) => logger.warn({ err }, 'discord connection error'));
		client.once(Events.ClientReady, (readyClient) => {
			connected = readyClient;
			up();
			for (const channelId of channelIds) {
				sendableChannel(readyClient, channelId).catch((err) =>
					logger.error({ err, channelId }, 'discord channel unusable: check DISCORD_CHANNELS'),
				);
			}
		});

		try {
			await client.login(token);
		} catch (err) {
			await client.destroy().catch(() => {});
			if (stopped) return;
			logger.error({ err, retryInMs: LOGIN_RETRY_MS }, 'discord login failed');
			retry = setTimeout(() => void connect(core), LOGIN_RETRY_MS);
		}
	};

	return {
		discord: {
			async post(channelId, text) {
				const channel = await sendableChannel(ready(), channelId);
				const message = await channel.send({ content: content(text) });
				return { messageId: message.id };
			},
			async react(channelId, messageId, emoji) {
				const channel = await sendableChannel(ready(), channelId);
				await channel.messages.react(messageId, emoji);
			},
			async dm(userId, text) {
				await ready().users.send(userId, { content: content(text) });
			},
		},
		start(core) {
			void connect(core);
		},
		async stop() {
			stopped = true;
			clearTimeout(retry);
			connected = undefined;
			await current?.destroy();
		},
	};
}
