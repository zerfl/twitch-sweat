import { sql } from 'kysely';
import type { Logger } from 'pino';
import type { Db } from '../db/database.ts';
import { migrateToLatest } from '../db/migrate.ts';
import { createBotAdmins } from './bot-admins.ts';
import { createChatOutbox } from './chat-outbox.ts';
import { createChatCommands } from './commands/index.ts';
import { createPeople } from './people.ts';
import { createPermissions } from './permissions.ts';
import type { Ports } from './ports.ts';
import { startProcessRun, type ProcessRun } from './process-runs.ts';
import { createTwitchTokenStore, type TwitchTokenStore } from './twitch-tokens.ts';
import type { ChatMessage, TwitchNotice } from './twitch.ts';

export interface CoreDeps {
	db: Db;
	ports: Ports;
	logger: Logger;
	/** Twitch user ID of the one Broadcaster this instance serves. */
	broadcasterId: string;
}

export interface Health {
	app: 'up';
	database: 'up' | 'down';
}

/** The application. Driving adapters (HTTP, Twitch, Discord) call into it; it reaches out only through ports. */
export interface Core {
	/** Applies migrations, then starts background work. */
	start(): Promise<void>;
	stop(): Promise<void>;
	health(): Promise<Health>;
	/** A message typed in the Broadcaster's chat. */
	handleChatMessage(message: ChatMessage): Promise<void>;
	/** A subscription notice in the Broadcaster's chat. */
	handleChatNotice(notice: TwitchNotice): Promise<void>;
	/** Where the Twitch adapter keeps the bot's token. Usable once started. */
	twitchTokens: TwitchTokenStore;
}

export function createCore({ db, ports, logger, broadcasterId }: CoreDeps): Core {
	const chat = createChatOutbox(ports.twitchChat, ports.clock, logger);
	const people = createPeople(db, ports.clock);
	const botAdmins = createBotAdmins({ db, clock: ports.clock, twitchUsers: ports.twitchUsers, people, broadcasterId });
	const permissions = createPermissions({ broadcasterId, botAdmins });
	const runChatCommand = createChatCommands({ permissions, botAdmins });
	// True for events from another channel in a shared chat session.
	const isForeign = (event: { sourceBroadcasterId: string | null }) =>
		event.sourceBroadcasterId !== null && event.sourceBroadcasterId !== broadcasterId;
	let run: ProcessRun | undefined;

	return {
		twitchTokens: createTwitchTokenStore(db, ports.clock),
		async start() {
			const applied = await migrateToLatest(db);
			logger.info({ applied }, 'migrations up to date');
			run = await startProcessRun(db, ports.clock, logger);
		},
		async stop() {
			chat.stop();
			await run?.stop();
			run = undefined;
		},
		async health() {
			const database = await sql`select 1`.execute(db).then(
				() => 'up' as const,
				() => 'down' as const,
			);
			return { app: 'up', database };
		},
		async handleChatMessage(message) {
			if (isForeign(message)) return;
			await people.remember(message.chatter);
			const reply = await runChatCommand(message);
			if (reply !== undefined) await chat.send(reply);
		},
		async handleChatNotice(notice) {
			if (isForeign(notice)) return;
			const seen = notice.chatter ? [notice.chatter] : [];
			if (notice.type === 'sub_gift') seen.push(notice.recipient);
			await people.remember(...seen);
		},
	};
}
