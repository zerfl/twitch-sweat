// Ports: everything the core needs from the outside world. Adapters in src/adapters implement them;
// test/harness/fakes.ts fakes them.

export interface Clock {
	now(): Date;
	/** Runs `task` every `intervalMs` until the returned function is called. */
	every(intervalMs: number, task: () => Promise<void>): () => void;
	/** Runs `task` once after `delayMs` unless the returned function is called first. */
	after(delayMs: number, task: () => Promise<void>): () => void;
}

export interface TwitchChat {
	/** Posts `text` in the Broadcaster's chat. Rejects when Twitch refuses or drops the message. */
	send(text: string): Promise<void>;
}

export interface TwitchUsers {
	/** The account currently holding `login`. Null when there is none or the login is malformed. */
	lookupByLogin(login: string): Promise<{ id: string; login: string; displayName: string } | null>;
}

export interface Ports {
	clock: Clock;
	twitchChat: TwitchChat;
	twitchUsers: TwitchUsers;
}
