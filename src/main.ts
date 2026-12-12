// Composition root: the only place that reads the environment and wires real adapters to the core.
import pino from 'pino';
import { createCloudflareImages } from './adapters/cloudflare-images.ts';
import { createDiscordAdapter } from './adapters/discord.ts';
import { startHttpServer } from './adapters/http/server.ts';
import { createOpenAIAdapter } from './adapters/openai.ts';
import { systemClock } from './adapters/system-clock.ts';
import { createTwitchAdapter } from './adapters/twitch/twitch.ts';
import { ConfigError, loadConfig, type Config } from './config.ts';
import { createCore } from './core/core.ts';
import type { Ports } from './core/ports.ts';
import { VERSION } from './version.ts';
import { createDatabase, waitForDatabase } from './db/database.ts';

let config: Config;
try {
	config = loadConfig(process.env);
} catch (err) {
	if (!(err instanceof ConfigError)) throw err;
	console.error(err.message);
	process.exit(1);
}

const logger = pino({ level: config.LOG_LEVEL });
const db = createDatabase(config.DATABASE_URL);

try {
	await waitForDatabase(db, logger);

	const twitch = config.TWITCH_ENABLED
		? createTwitchAdapter({
				clientId: config.TWITCH_CLIENT_ID,
				clientSecret: config.TWITCH_CLIENT_SECRET,
				broadcasterId: config.TWITCH_BROADCASTER_ID,
				seed: { accessToken: config.TWITCH_ACCESS_TOKEN, refreshToken: config.TWITCH_REFRESH_TOKEN },
				logger,
			})
		: undefined;
	if (!twitch) logger.warn('TWITCH_ENABLED is false: not connecting to Twitch');
	const discord = config.DISCORD_ENABLED
		? createDiscordAdapter({ token: config.DISCORD_BOT_TOKEN, channelIds: config.DISCORD_CHANNELS, logger })
		: undefined;
	if (!discord) logger.warn('DISCORD_ENABLED is false: not connecting to Discord');
	const openai = createOpenAIAdapter({
		apiKey: config.OPENAI_API_KEY,
		baseURL: config.CLOUDFLARE_AI_GATEWAY,
		textModel: config.OPENAI_MODEL,
		imageModel: config.OPENAI_IMAGE_MODEL,
	});
	const ports: Ports = {
		clock: systemClock,
		textModel: openai.textModel,
		imageModel: openai.imageModel,
		imageHost: createCloudflareImages({
			accountId: config.CLOUDFLARE_ACCOUNT_ID,
			apiToken: config.CLOUDFLARE_API_TOKEN,
			publicUrl: config.CLOUDFLARE_IMAGES_URL,
		}),
		twitchChat: twitch?.chat ?? {
			send: async (text) => logger.info({ text }, 'chat message not sent: Twitch is disabled'),
		},
		twitchUsers: twitch?.users ?? { lookupByLogin: async () => null },
		discord: discord?.discord ?? {
			post: async (channelId, text) => {
				logger.info({ channelId, text }, 'message not posted: Discord is disabled');
				return { messageId: null };
			},
			react: async () => {},
			dm: async (userId, text) => logger.info({ userId, text }, 'private message not sent: Discord is disabled'),
		},
	};

	const core = createCore({
		db,
		ports,
		logger,
		broadcasterId: config.TWITCH_BROADCASTER_ID,
		imagesPerMinute: config.OPENAI_IMAGES_PER_MINUTE,
		discord: { channelIds: config.DISCORD_CHANNELS, operatorId: config.DISCORD_ADMIN_USER_ID },
		maxAttempts: config.MAX_RETRIES,
	});
	await core.start();
	// Driving adapters (Twitch EventSub, Discord) start here, after the core.
	await twitch?.start(core);
	// Not awaited: Discord being unreachable must not keep the bot from starting.
	discord?.start(core);
	const http = await startHttpServer({ core, port: config.HTTP_PORT, publicUrl: config.PUBLIC_URL, logger });
	logger.info({ version: VERSION }, 'started');

	let stopping = false;
	const shutdown = async (signal: string) => {
		if (stopping) return;
		stopping = true;
		logger.info({ signal }, 'stopping');
		try {
			// The core first: running Generations finish and are announced through the adapters.
			await core.stop();
			twitch?.stop();
			await discord?.stop();
			await http.close();
			await db.destroy();
			logger.info('stopped');
			process.exit(0);
		} catch (err) {
			logger.fatal({ err }, 'shutdown failed');
			process.exit(1);
		}
	};
	process.on('SIGTERM', () => void shutdown('SIGTERM'));
	process.on('SIGINT', () => void shutdown('SIGINT'));
} catch (err) {
	logger.fatal({ err }, 'startup failed');
	process.exit(1);
}
