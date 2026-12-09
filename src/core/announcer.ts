import type { ChatOutbox } from './chat-outbox.ts';
import type { GenerationListener } from './generation/service.ts';

/** Tells Twitch chat how a Generation ended. Only Manual Generations asked for in chat, for now. */
export function createTwitchAnnouncer(chat: ChatOutbox): GenerationListener {
	return async ({ trigger, subjectName, result }) => {
		if (trigger.source !== 'twitch' || !trigger.requester) return;
		const requester = trigger.requester.displayName;
		await chat.send(
			result.status === 'succeeded'
				? `@${requester} requested generation for @${subjectName}. Here's the sweatling: ${result.imageUrl}`
				: `Sorry, ${requester}, I was unable to generate an image for you.`,
		);
	};
}
