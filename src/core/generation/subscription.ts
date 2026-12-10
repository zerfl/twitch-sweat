import type { SubTier, TwitchNotice, TwitchUser } from '../twitch.ts';

/** Subscription activity in the Broadcaster's chat asks for a Sweatling. `kind` is Twitch's notice type. */
export interface SubscriptionTrigger {
	kind: TwitchNotice['type'];
	source: 'twitch';
	/** Twitch's `message_id` of the notice; a second Trigger with the same one is a redelivery. */
	messageId: string;
	/** Null only for an anonymous community gift, whose Sweatling is for "Anonymous". */
	recipient: TwitchUser | null;
	/** Who paid for the gift this Trigger comes from; the Recipient themselves when they are rewarded for gifting. */
	gifter: TwitchUser | null;
	/** Links a `sub_gift` to the `community_sub_gift` it is part of. */
	communityGiftId: string | null;
	/** How many subs a `community_sub_gift` gave away. */
	giftTotal: number | null;
	subTier: SubTier | null;
	months: number | null;
}

export const ANONYMOUS = 'Anonymous';

export type SkipReason = 'anonymous_gifter' | 'anonymous_chatter' | 'opted_out' | 'banned_gifter';

/** What is stored about the people a notice names. */
export interface TriggerFacts {
	chatterOptedOut: boolean;
	chatterBanned: boolean;
	/** The recipient of a `sub_gift`. */
	recipientOptedOut: boolean;
}

export type TriggerDecision =
	| { outcome: 'generate'; trigger: SubscriptionTrigger }
	| {
			outcome: 'skip';
			kind: TwitchNotice['type'];
			reason: SkipReason;
			/** Who the Sweatling would have been for, and who paid for the gift. */
			recipient: TwitchUser | null;
			gifter: TwitchUser | null;
			communityGiftId: string | null;
	  };

/**
 * The Trigger rules: whether a notice asks for a Sweatling, for whom, or why not.
 * Pure; what is stored about the people involved (Opt-outs, Banned Gifters) comes in as `facts`.
 */
export function decideTrigger(notice: TwitchNotice, facts: TriggerFacts): TriggerDecision {
	const skip = (reason: SkipReason): TriggerDecision => ({
		outcome: 'skip',
		kind: notice.type,
		reason,
		recipient: notice.type === 'sub_gift' ? notice.recipient : notice.chatter,
		gifter: notice.type === 'sub_gift' ? notice.chatter : null,
		communityGiftId: 'communityGiftId' in notice ? notice.communityGiftId : null,
	});
	const generate = (
		details: Pick<SubscriptionTrigger, 'recipient'> & Partial<SubscriptionTrigger>,
	): TriggerDecision => ({
		outcome: 'generate',
		trigger: {
			kind: notice.type,
			source: 'twitch',
			messageId: notice.messageId,
			gifter: null,
			communityGiftId: null,
			giftTotal: null,
			subTier: null,
			months: null,
			...details,
		},
	});
	const { chatter } = notice;

	switch (notice.type) {
		case 'sub':
		case 'resub':
			if (!chatter) return skip('anonymous_chatter');
			if (facts.chatterOptedOut) return skip('opted_out');
			return generate({ recipient: chatter, subTier: notice.tier, months: notice.months });
		case 'prime_paid_upgrade':
			if (!chatter) return skip('anonymous_chatter');
			if (facts.chatterOptedOut) return skip('opted_out');
			return generate({ recipient: chatter, subTier: notice.tier });
		case 'gift_paid_upgrade':
			if (!chatter) return skip('anonymous_chatter');
			if (facts.chatterOptedOut) return skip('opted_out');
			return generate({ recipient: chatter });
		case 'pay_it_forward':
			if (!chatter) return skip('anonymous_chatter');
			if (facts.chatterOptedOut) return skip('opted_out');
			return generate({ recipient: chatter, gifter: chatter });
		case 'sub_gift':
			if (!chatter) return skip('anonymous_gifter');
			if (facts.chatterBanned) return skip('banned_gifter');
			if (facts.recipientOptedOut) return skip('opted_out');
			return generate({
				recipient: notice.recipient,
				gifter: chatter,
				communityGiftId: notice.communityGiftId,
				subTier: notice.tier,
				months: notice.months,
			});
		case 'community_sub_gift':
			if (facts.chatterBanned) return skip('banned_gifter');
			if (facts.chatterOptedOut) return skip('opted_out');
			return generate({
				recipient: chatter,
				gifter: chatter,
				communityGiftId: notice.communityGiftId,
				giftTotal: notice.total,
				subTier: notice.tier,
			});
	}
}

/** What the thank-you names: gifting when the Recipient is rewarded as Gifter, subscribing otherwise. */
export const thankedFor = (trigger: SubscriptionTrigger) =>
	trigger.kind === 'community_sub_gift' || trigger.kind === 'pay_it_forward' ? 'gifting' : 'subscribing';
