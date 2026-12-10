import { sql } from 'kysely';
import type { Logger } from 'pino';
import type { Db } from '../db/database.ts';
import { migrateToLatest } from '../db/migrate.ts';
import { createTwitchAnnouncer } from './announcer.ts';
import { createAnnouncements } from './announcements.ts';
import { createBotAdmins } from './bot-admins.ts';
import { createChatOutbox } from './chat-outbox.ts';
import { createChatCommands } from './commands/index.ts';
import { createDiscordInterface, type DiscordDm } from './discord.ts';
import { createInterpretation } from './generation/interpretation.ts';
import { createGenerationService, type GenerationService } from './generation/service.ts';
import { decideTrigger } from './generation/subscription.ts';
import { createMute } from './mute.ts';
import { createPeople } from './people.ts';
import { createPersonList } from './person-list.ts';
import { createPermissions } from './permissions.ts';
import type { Ports } from './ports.ts';
import { createSweatlingReader, type SweatlingReader } from './sweatling-reader.ts';
import { startProcessRun, type ProcessRun } from './process-runs.ts';
import { createSweatlingFeed, type SweatlingFeed } from './sweatling-feed.ts';
import { createSettings } from './settings.ts';
import { createMeanings } from './meanings.ts';
import { createSkippedTriggers } from './skipped-triggers.ts';
import { createTwitchTokenStore, type TwitchTokenStore } from './twitch-tokens.ts';
import type { ChatMessage, TwitchNotice } from './twitch.ts';
import { createCommandInvocations } from './command-invocations.ts';
import { createConnectionEvents, type RecordConnection } from './connection-events.ts';
import { createStatistics, type Statistics } from './statistics.ts';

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
	/** `MAX_RETRIES`: Attempts per Generation, the first included. */
	maxAttempts: number;
	/** Most Sweatlings replayed to one reconnecting WebSocket client. Default 100. */
	replayLimit?: number;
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
	/** Succeeded Generations for connected clients, with replay from a delivery sequence. */
	sweatlingFeed: SweatlingFeed;
	/** Finished Sweatlings, as clients read them. */
	sweatlings: SweatlingReader;
	// ticket-14
	/** The Twitch or Discord connection went up or down. Usable once started. */
	recordConnection: RecordConnection;
	/** Aggregates for dashboards. */
	statistics: Statistics;
}

export function createCore({
	db,
	ports,
	logger,
	broadcasterId,
	imagesPerMinute,
	discord,
	maxAttempts,
	replayLimit = 100,
}: CoreDeps): Core {
	const chat = createChatOutbox(ports.twitchChat, ports.clock, logger);
	const people = createPeople(db, ports.clock);
	const botAdmins = createBotAdmins({ db, clock: ports.clock, twitchUsers: ports.twitchUsers, people, broadcasterId });
	const permissions = createPermissions({ broadcasterId, botAdmins });
	const settings = createSettings(db, ports.clock);
	const meanings = createMeanings({ db, clock: ports.clock, twitchUsers: ports.twitchUsers, people });
	const interpretation = createInterpretation({ meanings, settings });
	// ticket-7
	const optOuts = createPersonList(db, ports.clock, 'opt_outs');
	const bannedGifters = createPersonList(db, ports.clock, 'banned_gifters');
	const skippedTriggers = createSkippedTriggers(db, ports.clock);
	const generations = createGenerationService({
		db,
		ports,
		people,
		logger,
		imagesPerMinute,
		maxAttempts,
		optOuts,
		bannedGifters,
		skippedTriggers,
		interpretation,
	});
	// ticket-11: Mute and the record of Announcements.
	const mute = createMute(db, ports.clock);
	const announcements = createAnnouncements(db, ports.clock);
	generations.subscribe(createTwitchAnnouncer({ chat, mute, announcements }));
	// ticket-14
	const commandInvocations = createCommandInvocations(db, ports.clock, logger);
	const discordInterface = createDiscordInterface({
		discord: ports.discord,
		...discord,
		generations,
		botAdmins,
		announcements,
		commandInvocations,
		logger,
	});
	generations.subscribe(discordInterface.announce);
	const sweatlingFeed = createSweatlingFeed({ db, imageHost: ports.imageHost, replayLimit });
	generations.subscribe(({ result }) => (result.status === 'succeeded' ? sweatlingFeed.push() : undefined));
	const runChatCommand = createChatCommands({
		permissions,
		botAdmins,
		generations,
		optOuts,
		bannedGifters,
		twitchUsers: ports.twitchUsers,
		people,
		settings,
		meanings,
		mute,
		commandInvocations,
	});
	// True for events from another channel in a shared chat session.
	const isForeign = (event: { sourceBroadcasterId: string | null }) =>
		event.sourceBroadcasterId !== null && event.sourceBroadcasterId !== broadcasterId;
	let run: ProcessRun | undefined;

	return {
		twitchTokens: createTwitchTokenStore(db, ports.clock),
		generations,
		sweatlingFeed,
		sweatlings: createSweatlingReader(db, ports.imageHost),
		recordConnection: createConnectionEvents(db, ports.clock, logger),
		statistics: createStatistics(db, ports.clock),
		async start() {
			const applied = await migrateToLatest(db);
			logger.info({ applied }, 'migrations up to date');
			run = await startProcessRun(db, ports.clock, logger);
			await generations.resume();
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
			const { chatter } = notice;
			const decision = decideTrigger(notice, {
				chatterOptedOut: chatter !== null && (await optOuts.has(chatter)),
				chatterBanned: chatter !== null && (await bannedGifters.has(chatter)),
				recipientOptedOut: notice.type === 'sub_gift' && (await optOuts.has(notice.recipient)),
			});
			if (decision.outcome === 'skip') {
				// A redelivery of a notice that made a Generation before the person opted out or was banned.
				if (await generations.knows(notice.messageId)) return;
				logger.info({ kind: decision.kind, reason: decision.reason }, 'trigger skipped');
				await skippedTriggers.record({
					trigger_kind: decision.kind,
					source: 'twitch',
					twitch_message_id: notice.messageId,
					subject_name: decision.recipient?.displayName ?? null,
					recipient_user_id: decision.recipient?.id ?? null,
					gifter_user_id: decision.gifter?.id ?? null,
					reason: decision.reason,
				});
				return;
			}
			await generations.submit(decision.trigger);
		},
	};
}
