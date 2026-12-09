import type { Clock } from '../core/ports.ts';

export const systemClock: Clock = {
	now: () => new Date(),
	every(intervalMs, task) {
		// Tasks handle their own errors; the catch only keeps a slip from crashing the process.
		const timer = setInterval(() => void task().catch(() => {}), intervalMs);
		return () => clearInterval(timer);
	},
};
