import type { Clock, Ports } from '../../src/core/ports.ts';

export interface FakeClock extends Clock {
	set(now: Date): void;
	/** Moves time forward, running every timer that falls due and awaiting its work. */
	advance(ms: number): Promise<void>;
}

export function createFakeClock(start = new Date('2026-01-01T00:00:00.000Z')): FakeClock {
	let now = start.getTime();
	const timers = new Set<{ intervalMs: number; due: number; task: () => Promise<void> }>();

	return {
		now: () => new Date(now),
		every(intervalMs, task) {
			const timer = { intervalMs, due: now + intervalMs, task };
			timers.add(timer);
			return () => timers.delete(timer);
		},
		set(date) {
			now = date.getTime();
		},
		async advance(ms) {
			const target = now + ms;
			for (;;) {
				const next = [...timers].filter((t) => t.due <= target).sort((a, b) => a.due - b.due)[0];
				if (!next) break;
				now = next.due;
				next.due += next.intervalMs;
				await next.task();
			}
			now = target;
		},
	};
}

/** Every port, faked. Add a fake here when a port is added to `Ports`. */
export interface Fakes extends Ports {
	clock: FakeClock;
}

export function createFakes(): Fakes {
	return { clock: createFakeClock() };
}
