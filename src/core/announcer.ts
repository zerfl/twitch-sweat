import type { ChatOutbox } from './chat-outbox.ts';
import type { FinishedGeneration, GenerationListener } from './generation/service.ts';
import { thankedFor, type SubscriptionTrigger } from './generation/subscription.ts';

/** Tells Twitch chat how a Generation ended. */
export function createTwitchAnnouncer(chat: ChatOutbox): GenerationListener {
	// Every Announcement of a subscription-triggered Generation leaves through here; Mute belongs here and nowhere else.
	const announceSubscription = async (_generation: FinishedGeneration, text: string) => {
		await chat.send(text);
	};

	return async (generation) => {
		const { trigger, subjectName, result } = generation;
		if (trigger.kind !== 'manual') {
			await announceSubscription(generation, subscriptionText(generation, trigger));
			return;
		}
		// The reply to a command, never muted.
		if (trigger.source !== 'twitch' || !trigger.requester) return;
		const requester = trigger.requester.displayName;
		await chat.send(
			result.status === 'succeeded'
				? `@${requester} requested generation for @${subjectName}. Here's the sweatling: ${result.imageUrl}`
				: `Sorry, ${requester}, I was unable to generate an image for you.`,
		);
	};
}

function subscriptionText({ subjectName, result }: FinishedGeneration, trigger: SubscriptionTrigger): string {
	const thanks = `Thank you @${trigger.recipient?.login ?? subjectName} for ${thankedFor(trigger)} dnkLove`;
	return result.status === 'succeeded'
		? `${thanks} This is for you: ${result.imageUrl}`
		: `${thanks} Unfortunately, I was unable to generate an image for you.`;
}
