import type { Logger } from 'pino';
import type { Db } from '../db/database.ts';
import type { CommandInvocationsTable } from '../db/schema.ts';
import type { Clock } from './ports.ts';

export interface CommandInvocation {
	/** Lowercase, without the `!`. */
	command: string;
	source: CommandInvocationsTable['source'];
	/** Twitch user ID of who typed it in chat, already in `users`. */
	callerUserId: string | null;
	/** Their login, for the log only. */
	callerLogin: string | null;
	/** Discord user ID of who sent it privately. */
	callerDiscordId: string | null;
	permitted: boolean;
}

/** The record of who ran which command, allowed or not. */
export interface CommandInvocations {
	/** Never rejects: a lost row must not cost the caller their reply. */
	record(invocation: CommandInvocation): Promise<void>;
}

export function createCommandInvocations(db: Db, clock: Clock, logger: Logger): CommandInvocations {
	return {
		async record({ command, source, callerUserId, callerLogin, callerDiscordId, permitted }) {
			logger.info({ command, source, caller: callerLogin ?? callerDiscordId, permitted }, 'command used');
			try {
				await db
					.insertInto('command_invocations')
					.values({
						command,
						source,
						caller_user_id: callerUserId,
						caller_discord_id: callerDiscordId,
						permitted,
						created_at: clock.now(),
					})
					.execute();
			} catch (err) {
				logger.error({ err, command }, 'command use not recorded');
			}
		},
	};
}
