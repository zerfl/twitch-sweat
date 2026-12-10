import type { Clock } from '../ports.ts';

export interface RateLimiter {
	/** Runs `task` as soon as the limit allows, in the order scheduled. */
	schedule(task: () => Promise<void>): void;
	/** Resolves once no task is running. Tasks still waiting for the limit are not running. */
	idle(): Promise<void>;
	/** Drops whatever is still waiting, and whatever is scheduled from now on. */
	stop(): void;
}

/** Starts at most `limit` tasks in any `windowMs`. Tasks must not reject. */
export function createRateLimiter(clock: Clock, limit: number, windowMs: number): RateLimiter {
	const waiting: (() => Promise<void>)[] = [];
	const running = new Set<Promise<void>>();
	const startedAt: number[] = [];
	let cancelWakeUp: (() => void) | undefined;
	let stopped = false;

	const drain = () => {
		while (waiting.length > 0) {
			const now = clock.now().getTime();
			while (startedAt[0] !== undefined && startedAt[0] <= now - windowMs) startedAt.shift();
			if (startedAt[0] !== undefined && startedAt.length >= limit) {
				cancelWakeUp ??= clock.after(startedAt[0] + windowMs - now, async () => {
					cancelWakeUp = undefined;
					drain();
				});
				return;
			}
			startedAt.push(now);
			const work = waiting.shift()!();
			running.add(work);
			void work.finally(() => running.delete(work));
		}
	};

	return {
		schedule(task) {
			if (stopped) return;
			waiting.push(task);
			drain();
		},
		async idle() {
			while (running.size > 0) await Promise.all(running);
		},
		stop() {
			stopped = true;
			waiting.length = 0;
			cancelWakeUp?.();
			cancelWakeUp = undefined;
		},
	};
}
