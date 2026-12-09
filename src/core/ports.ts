// Ports: everything the core needs from the outside world. Adapters in src/adapters implement them;
// test/harness/fakes.ts fakes them.

export interface Clock {
	now(): Date;
	/** Runs `task` every `intervalMs` until the returned function is called. */
	every(intervalMs: number, task: () => Promise<void>): () => void;
}

export interface Ports {
	clock: Clock;
}
