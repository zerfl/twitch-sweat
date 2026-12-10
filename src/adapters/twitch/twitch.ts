import { ApiClient } from '@twurple/api';
import { RefreshingAuthProvider } from '@twurple/auth';
import { EventSubWsListener } from '@twurple/eventsub-ws';
import type { Logger } from 'pino';
import type { Core } from '../../core/core.ts';
import type { TwitchChat, TwitchUsers } from '../../core/ports.ts';
import type { TwitchTokenSeed } from '../../core/twitch-tokens.ts';
import { isTwitchLogin, type ChatMessage, type TwitchNotice } from '../../core/twitch.ts';

export const TWITCH_SCOPES = ['user:read:chat', 'user:write:chat', 'user:bot'];

const MAX_MESSAGE_LENGTH = 500;

type MessageEvent = Parameters<Parameters<EventSubWsListener['onChannelChatMessage']>[2]>[0];
type NotificationEvent = Parameters<Parameters<EventSubWsListener['onChannelChatNotification']>[2]>[0];

export interface TwitchAdapterOptions {
	clientId: string;
	clientSecret: string;
	broadcasterId: string;
	/** Used only while the token table is empty. */
	seed: TwitchTokenSeed;
	logger: Logger;
}

export interface TwitchAdapter {
	/** The chat sender port. Sends are rejected until `start` has finished. */
	chat: TwitchChat;
	/** The user lookup port. Uses the app token, so it works before `start`. */
	users: TwitchUsers;
	/** Authenticates as the bot and begins delivering chat messages and notices to `core`. */
	start(core: Core): Promise<void>;
	stop(): void;
}

/** The bot's Twitch connection: EventSub over WebSocket in, Helix chat API out, tokens kept through the core. */
export function createTwitchAdapter({
	clientId,
	clientSecret,
	broadcasterId,
	seed,
	logger,
}: TwitchAdapterOptions): TwitchAdapter {
	const authProvider = new RefreshingAuthProvider({ clientId, clientSecret });
	const api = new ApiClient({ authProvider });
	const listener = new EventSubWsListener({ apiClient: api });
	let botUserId: string | undefined;

	return {
		chat: {
			async send(text) {
				if (!botUserId) throw new Error('Twitch is not connected yet');
				const bot = botUserId;
				// Twitch rejects longer messages outright.
				const trimmed = [...text].slice(0, MAX_MESSAGE_LENGTH).join('');
				await api.asUser(bot, (ctx) => ctx.chat.sendChatMessage(broadcasterId, trimmed));
			},
		},

		users: {
			async lookupByLogin(login) {
				if (!isTwitchLogin(login)) return null;
				const user = await api.users.getUserByName(login.toLowerCase());
				return user && { id: user.id, login: user.name, displayName: user.displayName };
			},
		},

		async start(core) {
			authProvider.onRefresh((userId, token) => {
				core.twitchTokens.save(token).then(
					() => logger.info({ userId }, 'twitch token refreshed'),
					(err: unknown) => logger.error({ err }, 'refreshed twitch token not stored'),
				);
			});
			authProvider.onRefreshFailure((userId, err) =>
				logger.error({ err, userId }, 'twitch token refresh failed; re-authorize the bot'),
			);
			const bot = await authProvider.addUserForToken(await core.twitchTokens.load(seed));
			botUserId = bot;

			listener.onUserSocketReady(() => {
				logger.info('twitch eventsub connected');
				void core.recordConnection({ service: 'twitch', event: 'connected' });
			});
			listener.onUserSocketDisconnect((_userId, err) => {
				logger.warn({ err }, 'twitch eventsub disconnected');
				void core.recordConnection({ service: 'twitch', event: 'disconnected', reason: err?.message });
			});
			listener.onSubscriptionCreateFailure((subscription, err) =>
				logger.error({ err, subscription: subscription.id }, 'twitch eventsub subscription failed'),
			);
			listener.onRevoke((subscription, status) =>
				logger.error({ subscription: subscription.id, status }, 'twitch eventsub subscription revoked'),
			);

			const deliver = (work: Promise<void>) =>
				void work.catch((err: unknown) => logger.error({ err }, 'twitch event not handled'));

			listener.onChannelChatMessage(broadcasterId, bot, (event) => {
				// The bot's own lines come back too.
				if (event.chatterId !== bot) deliver(core.handleChatMessage(toChatMessage(event)));
			});
			listener.onChannelChatNotification(broadcasterId, bot, (event) => {
				const notice = toNotice(event);
				if (notice) deliver(core.handleChatNotice(notice));
			});
			listener.start();
		},

		stop() {
			listener.stop();
		},
	};
}

function toChatMessage(event: MessageEvent): ChatMessage {
	return {
		messageId: event.messageId,
		sourceBroadcasterId: event.sourceBroadcasterId,
		chatter: { id: event.chatterId, login: event.chatterName, displayName: event.chatterDisplayName },
		text: event.messageText,
	};
}

/** Undefined for notice types the bot does not act on, including every `shared_chat_*` one. */
function toNotice(event: NotificationEvent): TwitchNotice | undefined {
	const base = {
		messageId: event.messageId,
		sourceBroadcasterId: event.sourceBroadcasterId,
		chatter: event.chatterIsAnonymous
			? null
			: { id: event.chatterId, login: event.chatterName, displayName: event.chatterDisplayName },
	};
	switch (event.type) {
		case 'sub':
			return { ...base, type: 'sub', tier: event.tier, isPrime: event.isPrime, months: event.durationMonths };
		case 'resub':
			return { ...base, type: 'resub', tier: event.tier, isPrime: event.isPrime, months: event.cumulativeMonths };
		case 'sub_gift':
			return {
				...base,
				type: 'sub_gift',
				tier: event.tier,
				recipient: { id: event.recipientId, login: event.recipientName, displayName: event.recipientDisplayName },
				communityGiftId: event.communityGiftId,
				months: event.durationMonths,
			};
		case 'community_sub_gift':
			return {
				...base,
				type: 'community_sub_gift',
				tier: event.tier,
				communityGiftId: event.id,
				total: event.amount,
			};
		case 'gift_paid_upgrade':
			return { ...base, type: 'gift_paid_upgrade' };
		case 'prime_paid_upgrade':
			return { ...base, type: 'prime_paid_upgrade', tier: event.tier };
		case 'pay_it_forward':
			return { ...base, type: 'pay_it_forward' };
		default:
			return undefined;
	}
}
