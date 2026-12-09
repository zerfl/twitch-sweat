import type { Core } from '../../src/core/core.ts';
import type { TwitchChat } from '../../src/core/ports.ts';
import type { TwitchNotice, TwitchUser } from '../../src/core/twitch.ts';

export const BROADCASTER: TwitchUser = { id: '1000', login: 'thebroadcaster', displayName: 'TheBroadcaster' };

export interface FakeTwitchChat extends TwitchChat {
	/** Texts sent to chat, oldest first. */
	sent: string[];
	/** Makes the next send fail. */
	failNext(error?: Error): void;
}

export function createFakeTwitchChat(): FakeTwitchChat {
	const failures: Error[] = [];
	const chat: FakeTwitchChat = {
		sent: [],
		failNext: (error = new Error('send failed')) => void failures.push(error),
		async send(text) {
			const failure = failures.shift();
			if (failure) throw failure;
			chat.sent.push(text);
		},
	};
	return chat;
}

let nextMessageId = 1;
const messageId = () => `msg-${nextMessageId++}`;

type Envelope = 'messageId' | 'sourceBroadcasterId';
type WithOptionalEnvelope<N> = N extends unknown ? Omit<N, Envelope> & Partial<Pick<TwitchNotice, Envelope>> : never;
export type NoticeInput = WithOptionalEnvelope<TwitchNotice>;

/** Plays Twitch: delivers chat messages and notices to the core the way the EventSub adapter does. */
export interface FakeTwitch {
	/** `user` types `text` in the Broadcaster's chat. */
	say(user: TwitchUser, text: string, extra?: { messageId?: string; sourceBroadcasterId?: string }): Promise<void>;
	/** A subscription notice appears in the Broadcaster's chat. */
	notice(notice: NoticeInput): Promise<void>;
}

export function createFakeTwitch(core: () => Core): FakeTwitch {
	return {
		say: (chatter, text, extra = {}) =>
			core().handleChatMessage({
				messageId: extra.messageId ?? messageId(),
				sourceBroadcasterId: extra.sourceBroadcasterId ?? null,
				chatter,
				text,
			}),
		notice: (notice) =>
			core().handleChatNotice({ messageId: messageId(), sourceBroadcasterId: null, ...notice } as TwitchNotice),
	};
}
