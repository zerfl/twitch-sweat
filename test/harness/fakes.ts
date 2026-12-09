import type { Clock, Ports } from '../../src/core/ports.ts';
import { createFakeDiscord, type FakeDiscord } from './discord.ts';
import {
	createFakeImageHost,
	createFakeImageModel,
	createFakeTextModel,
	type FakeImageHost,
	type FakeImageModel,
	type FakeTextModel,
} from './generation.ts';
import { createFakeTwitchChat, createFakeTwitchUsers, type FakeTwitchChat, type FakeTwitchUsers } from './twitch.ts';

export interface FakeClock extends Clock {
	set(now: Date): void;
	/** Moves time forward, running every timer that falls due and awaiting its work. */
	advance(ms: number): Promise<void>;
}

interface Timer {
	/** Absent for a one-shot timer. */
	intervalMs?: number;
	due: number;
	task: () => Promise<void>;
}

export function createFakeClock(start = new Date('2026-01-01T00:00:00.000Z')): FakeClock {
	let now = start.getTime();
	const timers = new Set<Timer>();

	const add = (timer: Timer) => {
		timers.add(timer);
		return () => void timers.delete(timer);
	};

	return {
		now: () => new Date(now),
		every: (intervalMs, task) => add({ intervalMs, due: now + intervalMs, task }),
		after: (delayMs, task) => add({ due: now + delayMs, task }),
		set(date) {
			now = date.getTime();
		},
		async advance(ms) {
			const target = now + ms;
			for (;;) {
				const next = [...timers].filter((t) => t.due <= target).sort((a, b) => a.due - b.due)[0];
				if (!next) break;
				now = next.due;
				if (next.intervalMs === undefined) timers.delete(next);
				else next.due += next.intervalMs;
				await next.task();
			}
			now = target;
		},
	};
}

/** Every port, faked. Add a fake here when a port is added to `Ports`. */
export interface Fakes extends Ports {
	clock: FakeClock;
	twitchChat: FakeTwitchChat;
	twitchUsers: FakeTwitchUsers;
	textModel: FakeTextModel;
	imageModel: FakeImageModel;
	imageHost: FakeImageHost;
	discord: FakeDiscord;
}

export function createFakes(): Fakes {
	const clock = createFakeClock();
	return {
		clock,
		twitchChat: createFakeTwitchChat(),
		twitchUsers: createFakeTwitchUsers(),
		textModel: createFakeTextModel(clock),
		imageModel: createFakeImageModel(clock),
		imageHost: createFakeImageHost(clock),
		discord: createFakeDiscord(),
	};
}
