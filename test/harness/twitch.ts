import type { Core } from '../../src/core/core.ts';
import type { TwitchChat, TwitchUsers } from '../../src/core/ports.ts';
import { isTwitchLogin, type TwitchNotice, type TwitchUser } from '../../src/core/twitch.ts';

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

export interface FakeTwitchUsers extends TwitchUsers {
	/** Accounts that exist on Twitch. Change a login here to rename someone. */
	known: TwitchUser[];
	add(...users: TwitchUser[]): void;
	/** Logins that reached Helix, oldest first. */
	lookups: string[];
	/** Makes the next lookup fail, as when Helix is down. */
	failNext(error?: Error): void;
}

export function createFakeTwitchUsers(): FakeTwitchUsers {
	const failures: Error[] = [];
	const users: FakeTwitchUsers = {
		known: [],
		lookups: [],
		add: (...added) => void users.known.push(...added),
		failNext: (error = new Error('Helix failed')) => void failures.push(error),
		async lookupByLogin(login) {
			if (!isTwitchLogin(login)) return null;
			users.lookups.push(login);
			const failure = failures.shift();
			if (failure) throw failure;
			const found = users.known.find((user) => user.login === login.toLowerCase());
			return found ? { ...found } : null;
		},
	};
	return users;
}

let nextMessageId = 1;
const messageId = () => `msg-${nextMessageId++}`;

type Envelope = 'messageId' | 'sourceBroadcasterId';
// `months` of a gifted sub defaults to 1.
type Optional<N> = N extends { type: 'sub_gift' } ? Envelope | 'months' : Envelope;
type WithOptionalEnvelope<N> = N extends unknown
	? Omit<N, Optional<N>> & Partial<Pick<N, Optional<N> & keyof N>>
	: never;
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
			core().handleChatNotice({
				messageId: messageId(),
				sourceBroadcasterId: null,
				...(notice.type === 'sub_gift' ? { months: 1 } : {}),
				...notice,
			} as TwitchNotice),
	};
}
