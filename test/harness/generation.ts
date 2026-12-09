import type { ImageHost, ImageModel, TextModel, TextRequest } from '../../src/core/ports.ts';
import type { FakeClock } from './fakes.ts';

interface Scriptable {
	/** Makes the next call fail. */
	failNext(error?: Error): void;
	/** Each call moves the clock forward by this much. */
	takes(ms: number): void;
}

function scriptable(clock: FakeClock, what: string) {
	const failures: Error[] = [];
	let durationMs = 0;
	return {
		failNext: (error = new Error(`${what} failed`)) => void failures.push(error),
		takes: (ms: number) => void (durationMs = ms),
		/** Call at the start of the faked operation. */
		play() {
			clock.set(new Date(clock.now().getTime() + durationMs));
			const failure = failures.shift();
			if (failure) throw failure;
		},
	};
}

export interface FakeTextModel extends TextModel, Scriptable {
	/** What the core asked, oldest first. */
	requests: TextRequest[];
	/** The text every following call returns. */
	replyWith(text: string): void;
	/** Runs inside every following call, before it answers. */
	beforeReply(hook: () => Promise<void>): void;
}

export function createFakeTextModel(clock: FakeClock): FakeTextModel {
	const script = scriptable(clock, 'text model');
	let reply = 'An oil painting of a cute BLUE round-faced avatar with blue skin';
	let hook: (() => Promise<void>) | undefined;
	const model: FakeTextModel = {
		requests: [],
		failNext: script.failNext,
		takes: script.takes,
		replyWith: (text) => void (reply = text),
		beforeReply: (h) => void (hook = h),
		async complete(request) {
			model.requests.push(request);
			await hook?.();
			script.play();
			return { text: reply, model: 'fake-text-model', usage: { inputTokens: 900, outputTokens: 150 } };
		},
	};
	return model;
}

export interface FakeImageModel extends ImageModel, Scriptable {
	/** Prompts received, oldest first. */
	prompts: string[];
	/** The bytes every call returns. */
	image: Uint8Array;
	/** Makes the next call wait until `release` is called. */
	holdNext(): { release(): void };
}

export function createFakeImageModel(clock: FakeClock): FakeImageModel {
	const script = scriptable(clock, 'image model');
	const holds: Promise<void>[] = [];
	const model: FakeImageModel = {
		prompts: [],
		image: new Uint8Array([137, 80, 78, 71]),
		failNext: script.failNext,
		takes: script.takes,
		holdNext() {
			const { promise, resolve } = Promise.withResolvers<void>();
			holds.push(promise);
			return { release: resolve };
		},
		async generate(prompt) {
			model.prompts.push(prompt);
			await holds.shift();
			script.play();
			return { image: model.image, model: 'fake-image-model', usage: { inputTokens: 160, outputTokens: 1056 } };
		},
	};
	return model;
}

export interface FakeImageHost extends ImageHost, Scriptable {
	/** Images stored, oldest first. */
	uploads: { imageId: string; data: Uint8Array; metadata: Record<string, unknown> }[];
}

export function createFakeImageHost(clock: FakeClock): FakeImageHost {
	const script = scriptable(clock, 'image host');
	const host: FakeImageHost = {
		uploads: [],
		failNext: script.failNext,
		takes: script.takes,
		async upload(data, metadata) {
			script.play();
			const imageId = `img-${host.uploads.length + 1}`;
			host.uploads.push({ imageId, data, metadata });
			return { imageId };
		},
		url: (imageId) => `https://images.test/${imageId}.png`,
	};
	return host;
}
