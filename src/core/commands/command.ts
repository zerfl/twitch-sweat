import type { Permission } from '../permissions.ts';
import type { TwitchUser } from '../twitch.ts';

export interface CommandContext {
	caller: TwitchUser;
	/** Everything after the command name, trimmed. */
	args: string;
}

export interface Command {
	/** Lowercase, without the `!`. */
	name: string;
	/** Callers without it are ignored silently. */
	permission: Permission;
	/** Returns the chat reply, or nothing to stay silent. */
	run(ctx: CommandContext): Promise<string | undefined> | string | undefined;
}
