import type { Announcements } from './announcements.ts';
import type { ChatOutbox } from './chat-outbox.ts';
import type { Settings } from './settings.ts';
import type { FinishedGeneration, GenerationListener } from './generation/service.ts';
import { thankedFor, type SubscriptionTrigger } from './generation/subscription.ts';

export interface TwitchAnnouncerDeps {
	chat: ChatOutbox;
	settings: Settings;
	announcements: Announcements;
}

/** Tells Twitch chat how a Generation ended. */
export function createTwitchAnnouncer({ chat, settings, announcements }: TwitchAnnouncerDeps): GenerationListener {
	const say = (generation: FinishedGeneration, text: string) =>
		chat.send(text, (outcome) => announcements.record(generation.id, 'twitch', outcome));

	// Every Announcement of a subscription-triggered Generation leaves through here; Mute applies here and nowhere else.
	const announceSubscription = async (generation: FinishedGeneration, text: string) => {
		if (await settings.muted()) await announcements.record(generation.id, 'twitch', 'muted');
		else await say(generation, text);
	};

	return async (generation) => {
		const { trigger, subjectName, result } = generation;
		if (trigger.kind !== 'manual') {
			if (result.status === 'skipped') return;
			await announceSubscription(generation, subscriptionText(generation, trigger));
			return;
		}
		// The reply to a command, never muted.
		if (trigger.source !== 'twitch' || !trigger.requester) return;
		// By login, which is what Twitch turns into a mention.
		const requester = trigger.requester.login;
		if (result.status === 'skipped') {
			await chat.send(optedOutReply(requester, subjectName));
			return;
		}
		await say(
			generation,
			result.status === 'succeeded'
				? `@${requester} requested generation for @${subjectName}. Here's the sweatling: ${result.imageUrl}`
				: `Sorry, ${requester}, I was unable to generate an image for you.`,
		);
	};
}

/** What a requester is told when the name they asked for has opted out. */
export const optedOutReply = (requester: string, subjectName: string) =>
	`@${requester} ${subjectName} does not partake in ai sweatlings.`;

function subscriptionText({ subjectName, result }: FinishedGeneration, trigger: SubscriptionTrigger): string {
	const thanks = `Thank you @${trigger.recipient?.login ?? subjectName} for ${thankedFor(trigger)} dnkLove`;
	return result.status === 'succeeded'
		? `${thanks} This is for you: ${result.imageUrl}`
		: `${thanks} Unfortunately, I was unable to generate an image for you.`;
}
