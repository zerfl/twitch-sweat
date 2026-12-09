import { sql } from 'kysely';
import type { Logger } from 'pino';
import type { Db } from '../db/database.ts';
import { migrateToLatest } from '../db/migrate.ts';
import { createTwitchAnnouncer } from './announcer.ts';
import { createBotAdmins } from './bot-admins.ts';
import { createChatOutbox } from './chat-outbox.ts';
import { createChatCommands } from './commands/index.ts';
import { createDiscordInterface, type DiscordDm } from './discord.ts';
import { createGenerationService, type GenerationService } from './generation/service.ts';
import { decideTrigger } from './generation/subscription.ts';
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
	/** `OPENAI_IMAGES_PER_MINUTE`. */
	imagesPerMinute: number;
	discord: {
		/** `DISCORD_CHANNELS`: where Announcements are posted. */
		channelIds: string[];
		/** `DISCORD_ADMIN_USER_ID`: the Operator's Discord user ID. */
		operatorId: string;
	};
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
	/** A private message sent to the bot on Discord. */
	handleDiscordDm(dm: DiscordDm): Promise<void>;
	/** Where the Twitch adapter keeps the bot's token. Usable once started. */
	twitchTokens: TwitchTokenStore;
	/** Submit a Trigger; subscribe to Generations that end. */
	generations: GenerationService;
}

export function createCore({ db, ports, logger, broadcasterId, imagesPerMinute, discord }: CoreDeps): Core {
	const chat = createChatOutbox(ports.twitchChat, ports.clock, logger);
	const people = createPeople(db, ports.clock);
	const botAdmins = createBotAdmins({ db, clock: ports.clock, twitchUsers: ports.twitchUsers, people, broadcasterId });
	const permissions = createPermissions({ broadcasterId, botAdmins });
	const generations = createGenerationService({ db, ports, people, logger, imagesPerMinute });
	generations.subscribe(createTwitchAnnouncer(chat));
	const discordInterface = createDiscordInterface({
		discord: ports.discord,
		...discord,
		generations,
		botAdmins,
		logger,
	});
	generations.subscribe(discordInterface.announce);
	const runChatCommand = createChatCommands({ permissions, botAdmins, generations });
	// True for events from another channel in a shared chat session.
	const isForeign = (event: { sourceBroadcasterId: string | null }) =>
		event.sourceBroadcasterId !== null && event.sourceBroadcasterId !== broadcasterId;
	let run: ProcessRun | undefined;

	return {
		twitchTokens: createTwitchTokenStore(db, ports.clock),
		generations,
		async start() {
			const applied = await migrateToLatest(db);
			logger.info({ applied }, 'migrations up to date');
			run = await startProcessRun(db, ports.clock, logger);
		},
		async stop() {
			generations.stop();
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
		handleDiscordDm: discordInterface.handleDm,
		async handleChatNotice(notice) {
			if (isForeign(notice)) return;
			const seen = notice.chatter ? [notice.chatter] : [];
			if (notice.type === 'sub_gift') seen.push(notice.recipient);
			await people.remember(...seen);

			// ticket-6: subscription notices become Triggers.
			const decision = decideTrigger(notice);
			if (decision.outcome === 'skip') {
				logger.info({ kind: decision.kind, reason: decision.reason }, 'trigger skipped');
				return;
			}
			await generations.submit(decision.trigger);
		},
	};
}
