// Ports: everything the core needs from the outside world. Adapters in src/adapters implement them;
// test/harness/fakes.ts fakes them.

export interface Clock {
	now(): Date;
	/** Runs `task` every `intervalMs` until the returned function is called. */
	every(intervalMs: number, task: () => Promise<void>): () => void;
	/** Runs `task` once after `delayMs` unless the returned function is called first. */
	after(delayMs: number, task: () => Promise<void>): () => void;
}

export interface TokenUsage {
	inputTokens: number;
	outputTokens: number;
}

export interface TextRequest {
	instructions: string;
	input: string;
}

export interface TextModel {
	/** Rejects when the model fails, refuses or returns no text. `model` is the name the provider reports. */
	complete(request: TextRequest): Promise<{ text: string; model: string; usage: TokenUsage | null }>;
}

export interface ImageModel {
	/** One request to the provider, never retried by the adapter, so the core can count Attempts. */
	generate(prompt: string): Promise<{ image: Uint8Array; model: string; usage: TokenUsage | null }>;
}

export interface ImageHost {
	/** Stores the image under an ID of the host's choosing. */
	upload(image: Uint8Array, metadata: Record<string, unknown>): Promise<{ imageId: string }>;
	/** Public link to a stored image. */
	url(imageId: string): string;
}

export interface TwitchChat {
	/** Posts `text` in the Broadcaster's chat. Rejects when Twitch refuses or drops the message. */
	send(text: string): Promise<void>;
}

export interface TwitchUsers {
	/** The account currently holding `login`. Null when there is none or the login is malformed. */
	lookupByLogin(login: string): Promise<{ id: string; login: string; displayName: string } | null>;
}

export interface Discord {
	/** Posts `text` in a channel. Rejects when Discord refuses or cannot be reached. No message ID when Discord is disabled. */
	post(channelId: string, text: string): Promise<{ messageId: string | null }>;
	/** Adds the bot's own reaction to a message. Rejects when Discord refuses or cannot be reached. */
	react(channelId: string, messageId: string, emoji: string): Promise<void>;
	/** Sends `text` to a Discord user privately. Rejects when Discord refuses or cannot be reached. */
	dm(userId: string, text: string): Promise<void>;
}

export interface Ports {
	clock: Clock;
	textModel: TextModel;
	imageModel: ImageModel;
	imageHost: ImageHost;
	twitchChat: TwitchChat;
	twitchUsers: TwitchUsers;
	discord: Discord;
}
