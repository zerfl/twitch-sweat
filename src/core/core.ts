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
import { createVotes, type DiscordReaction } from './votes.ts';
import { createStyles } from './styles.ts';
import { createInterpretation } from './generation/interpretation.ts';
import {
	createGenerationService,
	RESUME_WINDOW_MS,
	type FinishedGeneration,
	type GenerationListener,
	type GenerationService,
} from './generation/service.ts';
import { decideTrigger } from './generation/subscription.ts';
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
	/** How long `stop` waits for running Generations. Default 25 s, inside the container's stop grace period. */
	stopGraceMs?: number;
}

export interface Health {
	app: 'up';
	database: 'up' | 'down';
}

/** The application. Driving adapters (HTTP, Twitch, Discord) call into it; it reaches out only through ports. */
export interface Core {
	/** Applies migrations, then starts background work. */
	start(): Promise<void>;
	/**
	 * Starts no further Generation, lets the running ones finish and be announced (up to the stop grace period), then
	 * stops background work. Adapters must stay up until it resolves.
	 */
	stop(): Promise<void>;
	health(): Promise<Health>;
	/** A message typed in the Broadcaster's chat. */
	handleChatMessage(message: ChatMessage): Promise<void>;
	/** A subscription notice in the Broadcaster's chat. */
	handleChatNotice(notice: TwitchNotice): Promise<void>;
	/** A private message sent to the bot on Discord. */
	handleDiscordDm(dm: DiscordDm): Promise<void>;
	/** A reaction added to, taken off or cleared from a message the bot can see on Discord. */
	handleDiscordReaction(reaction: DiscordReaction): Promise<void>;
	/** Where the Twitch adapter keeps the bot's token. Usable once started. */
	twitchTokens: TwitchTokenStore;
	/** Submit a Trigger; subscribe to Generations that end. */
	generations: GenerationService;
	/** Succeeded Generations for connected clients, with replay from a delivery sequence. */
	sweatlingFeed: SweatlingFeed;
	/** Finished Sweatlings, as clients read them. */
	sweatlings: SweatlingReader;
	/**
	 * The Twitch or Discord connection went up or down. Usable once started. The first `connected` of a service is also
	 * when what could not be announced there around the restart is announced. Never rejects.
	 */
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
	stopGraceMs = 25_000,
}: CoreDeps): Core {
	const chat = createChatOutbox(ports.twitchChat, ports.clock, logger);
	const people = createPeople(db, ports.clock);
	const botAdmins = createBotAdmins({ db, clock: ports.clock, twitchUsers: ports.twitchUsers, people, broadcasterId });
	const permissions = createPermissions({ broadcasterId, botAdmins });
	const settings = createSettings(db, ports.clock);
	const meanings = createMeanings({ db, clock: ports.clock, twitchUsers: ports.twitchUsers, people });
	const interpretation = createInterpretation({ meanings, settings });
	const optOuts = createPersonList(db, ports.clock, 'opt_outs');
	const bannedGifters = createPersonList(db, ports.clock, 'banned_gifters');
	const skippedTriggers = createSkippedTriggers(db, ports.clock, logger);
	const styles = createStyles(db, ports.clock);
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
		styles,
	});
	const announcements = createAnnouncements(db, ports.clock, logger);
	const twitchAnnouncer = createTwitchAnnouncer({ chat, settings, announcements });
	generations.subscribe(twitchAnnouncer);
	const commandInvocations = createCommandInvocations(db, ports.clock, logger);
	const discordInterface = createDiscordInterface({
		discord: ports.discord,
		...discord,
		generations,
		botAdmins,
		styles,
		announcements,
		commandInvocations,
		logger,
	});
	generations.subscribe(discordInterface.announce);
	const votes = createVotes(db, ports.clock, logger);
	const sweatlingFeed = createSweatlingFeed({ db, imageHost: ports.imageHost, replayLimit });
	generations.subscribe(async (generation) => {
		const { id, result } = generation;
		if (result.status !== 'succeeded') return;
		const status = await sweatlingFeed.push().then(
			() => 'sent' as const,
			(err: unknown) => {
				logger.error({ err, generationId: id }, 'sweatling not pushed to websocket clients');
				return 'failed' as const;
			},
		);
		await announcements.record(generation, 'websocket', status);
	});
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
		commandInvocations,
		styles,
	});
	// True for events from another channel in a shared chat session.
	const isForeign = (event: { sourceBroadcasterId: string | null }) =>
		event.sourceBroadcasterId !== null && event.sourceBroadcasterId !== broadcasterId;
	let run: ProcessRun | undefined;

	const logDuplicate = (messageId: string, kind: string) =>
		logger.info({ messageId, kind }, 'duplicate notice ignored');

	const recordConnection = createConnectionEvents(db, ports.clock, logger);
	const announcers: Record<'twitch' | 'discord', GenerationListener> = {
		twitch: twitchAnnouncer,
		discord: discordInterface.announce,
	};
	/** What a start leaves to announce once a service is connected. */
	let startup: { startedAt: Date; ended: FinishedGeneration[]; announced: Set<'twitch' | 'discord'> } | undefined;

	/**
	 * Announces on `service` what it was never told around the restart: Generations ended at startup, and ones that
	 * finished shortly before it and have no `announcements` row there. Once per start.
	 */
	const announceMissed = async (service: 'twitch' | 'discord') => {
		if (!startup || startup.announced.has(service)) return;
		startup.announced.add(service);
		const { startedAt, ended } = startup;
		const recent = await generations.finishedBetween(new Date(startedAt.getTime() - RESUME_WINDOW_MS), startedAt);
		const told = await announcements.recordedFor(
			recent.map((generation) => generation.id),
			service,
		);
		// Discord is only told about Sweatlings, so a failed Generation never has a row there.
		const missed = recent.filter(
			({ id, result }) => !told.has(id) && (service === 'twitch' || result.status === 'succeeded'),
		);
		const byId = new Map([...ended, ...missed].map((generation) => [generation.id, generation]));
		for (const generation of byId.values()) {
			logger.info(
				{ generationId: generation.id, subjectName: generation.subjectName, service },
				'announcing after the restart',
			);
			await announcers[service](generation);
		}
	};

	return {
		twitchTokens: createTwitchTokenStore(db, ports.clock),
		generations,
		sweatlingFeed,
		sweatlings: createSweatlingReader(db, ports.imageHost),
		async recordConnection(change) {
			await recordConnection(change);
			if (change.event !== 'connected') return;
			await announceMissed(change.service).catch((err: unknown) =>
				logger.error({ err, service: change.service }, 'announcing after the restart failed'),
			);
		},
		statistics: createStatistics(db, ports.clock),
		async start() {
			const applied = await migrateToLatest(db);
			logger.info({ applied }, 'migrations up to date');
			run = await startProcessRun(db, ports.clock, logger);
			const startedAt = ports.clock.now();
			startup = { startedAt, ended: await generations.resume(), announced: new Set() };
		},
		async stop() {
			await generations.stop(stopGraceMs);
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
		handleDiscordReaction: votes.handleReaction,
		async handleChatNotice(notice) {
			if (isForeign(notice)) return;
			const seen = notice.chatter ? [notice.chatter] : [];
			if (notice.type === 'sub_gift') seen.push(notice.recipient);
			await people.remember(...seen);

			const { chatter } = notice;
			const decision = decideTrigger(notice, {
				chatterOptedOut: chatter !== null && (await optOuts.has(chatter)),
				chatterBanned: chatter !== null && (await bannedGifters.has(chatter)),
				recipientOptedOut: notice.type === 'sub_gift' && (await optOuts.has(notice.recipient)),
			});
			if (decision.outcome === 'skip') {
				// A redelivery of a notice that made a Generation before the person opted out or was banned.
				if (await generations.knows(notice.messageId)) return logDuplicate(notice.messageId, decision.kind);
				logger.info({ kind: decision.kind, reason: decision.reason }, 'trigger skipped');
				await skippedTriggers.record({
					trigger_kind: decision.kind,
					source: 'twitch',
					twitch_message_id: notice.messageId,
					subject_name: decision.recipient?.displayName ?? null,
					recipient_user_id: decision.recipient?.id ?? null,
					gifter_user_id: decision.gifter?.id ?? null,
					community_gift_id: decision.communityGiftId,
					reason: decision.reason,
				});
				return;
			}
			const submission = await generations.submit(decision.trigger);
			if (submission.status === 'duplicate') logDuplicate(notice.messageId, decision.trigger.kind);
		},
	};
}
