import type { Logger } from 'pino';
import type { Clock, TwitchChat } from './ports.ts';

// Twitch allows a non-moderator 20 messages per 30 seconds.
const LIMIT = 20;
const WINDOW_MS = 30_000;

export interface ChatOutbox {
	/** Queues `text` for the Broadcaster's chat. Resolves once it is sent, has failed, or is left waiting for the rate limit. */
	send(text: string): Promise<void>;
	/** Drops whatever is still waiting. */
	stop(): void;
}

/** Everything the bot says in Twitch chat goes through here, in order and under the rate limit. */
export function createChatOutbox(chat: TwitchChat, clock: Clock, logger: Logger): ChatOutbox {
	const waiting: string[] = [];
	const sentAt: number[] = [];
	let cancelWakeUp: (() => void) | undefined;
	let work = Promise.resolve();

	const drain = async () => {
		while (waiting.length > 0) {
			const now = clock.now().getTime();
			while (sentAt[0] !== undefined && sentAt[0] <= now - WINDOW_MS) sentAt.shift();
			if (sentAt[0] !== undefined && sentAt.length >= LIMIT) {
				cancelWakeUp ??= clock.after(sentAt[0] + WINDOW_MS - now, () => {
					cancelWakeUp = undefined;
					return schedule();
				});
				return;
			}
			const text = waiting.shift()!;
			sentAt.push(now);
			try {
				await chat.send(text);
			} catch (err) {
				logger.error({ err, text }, 'chat message not sent');
			}
		}
	};
	const schedule = () => (work = work.then(drain));

	return {
		send(text) {
			waiting.push(text);
			return schedule();
		},
		stop() {
			waiting.length = 0;
			cancelWakeUp?.();
			cancelWakeUp = undefined;
		},
	};
}
