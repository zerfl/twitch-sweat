// What Twitch tells the core, as plain data. The EventSub adapter builds these; tests build them by hand.

export interface TwitchUser {
	id: string;
	login: string;
	displayName: string;
}

/** Helix fails a whole request over one malformed login, so check before asking. */
export const isTwitchLogin = (login: string) => /^[a-z0-9_]{1,25}$/i.test(login);

interface Envelope {
	/** Twitch's `message_id`, unique per message and per notice. */
	messageId: string;
	/** Channel the event happened in during a shared chat session; null outside one. */
	sourceBroadcasterId: string | null;
}

export interface ChatMessage extends Envelope {
	chatter: TwitchUser;
	text: string;
}

export type SubTier = '1000' | '2000' | '3000';

interface NoticeBase extends Envelope {
	/** Null when Twitch hides who it was (anonymous gifts). */
	chatter: TwitchUser | null;
}

/**
 * A `channel.chat.notification` the bot cares about. For gifts the chatter is the Gifter.
 * `months` is the length bought for a `sub` or gifted with a `sub_gift`, and the cumulative total for a `resub`.
 */
export type TwitchNotice =
	| (NoticeBase & { type: 'sub'; tier: SubTier; isPrime: boolean; months: number })
	| (NoticeBase & { type: 'resub'; tier: SubTier; isPrime: boolean; months: number })
	| (NoticeBase & {
			type: 'sub_gift';
			tier: SubTier;
			recipient: TwitchUser;
			communityGiftId: string | null;
			months: number;
	  })
	| (NoticeBase & { type: 'community_sub_gift'; tier: SubTier; communityGiftId: string; total: number })
	| (NoticeBase & { type: 'gift_paid_upgrade' })
	| (NoticeBase & { type: 'prime_paid_upgrade'; tier: SubTier })
	| (NoticeBase & { type: 'pay_it_forward' });
