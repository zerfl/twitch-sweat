import pino from 'pino';
import { onTestFinished } from 'vitest';
import { startHttpServer, type HttpServer } from '../../src/adapters/http/server.ts';
import { createCore, type Core } from '../../src/core/core.ts';
import { createDatabase, type Db } from '../../src/db/database.ts';
import { createFakeDiscordClient, DISCORD_CHANNELS, OPERATOR_DISCORD_ID, type FakeDiscordClient } from './discord.ts';
import { createFakes, type Fakes } from './fakes.ts';
import { createMigratedDatabase } from './postgres.ts';
import { BROADCASTER, createFakeTwitch, type FakeTwitch } from './twitch.ts';
import { connectWs, type WsClient, type WsConnectOptions } from './ws.ts';

export type LogLine = { level: number; msg: string } & Record<string, unknown>;

export interface TestApp {
	core: Core;
	db: Db;
	fakes: Fakes;
	/** Delivers chat messages and notices as Twitch would. What the bot said is in `fakes.twitchChat.sent`. */
	twitch: FakeTwitch;
	/** Delivers private messages as Discord would. What the bot sent is in `fakes.discord.posts` and `.dms`. */
	discord: FakeDiscordClient;
	/** Base URL of the real HTTP adapter, on an ephemeral port. */
	url: string;
	get(path: string): Promise<Response>;
	/** Connects a WebSocket client; resolves once the server has sent `live`. */
	ws(options?: WsConnectOptions): Promise<WsClient>;
	/** Every line the app logged, `debug` and up, parsed. */
	logs: LogLine[];
	/** Resolves once no Generation is running. One waiting for the images-per-minute limit is not running. */
	idle(): Promise<void>;
	stop(): Promise<void>;
	/** Stops, then boots again on the same database and fakes, as a redeploy would. */
	restart(): Promise<void>;
}

/**
 * Boots the core with fake ports, a fresh, already migrated Postgres database and the real HTTP adapter.
 * Everything is torn down when the calling test finishes.
 */
export async function bootApp({
	imagesPerMinute = 100,
	maxAttempts = 3,
	replayLimit = 100,
	wsPingIntervalMs = 30_000,
	/** How long `stop` waits for running Generations. 0: not at all, so a test may leave one held. */
	stopGraceMs = 0,
} = {}): Promise<TestApp> {
	const db = createDatabase(await createMigratedDatabase());
	const fakes = createFakes();
	const logs: LogLine[] = [];
	const logger = pino({ level: 'debug' }, { write: (line: string) => void logs.push(JSON.parse(line)) });

	let http: HttpServer | undefined;

	const start = async () => {
		const core = createCore({
			db,
			ports: fakes,
			logger,
			broadcasterId: BROADCASTER.id,
			imagesPerMinute,
			discord: { channelIds: DISCORD_CHANNELS, operatorId: OPERATOR_DISCORD_ID },
			maxAttempts,
			replayLimit,
			stopGraceMs,
		});
		await core.start();
		http = await startHttpServer({ core, port: 0, host: '127.0.0.1', logger, wsPingIntervalMs });
		app.core = core;
		app.url = `http://127.0.0.1:${http.port}`;
	};
	const stop = async () => {
		if (!http) return;
		const server = http;
		http = undefined;
		await app.core.stop();
		await server.close();
	};

	const app = {
		db,
		fakes,
		logs,
		twitch: createFakeTwitch(() => app.core),
		discord: createFakeDiscordClient(() => app.core),
		get: (path: string) => fetch(app.url + path),
		ws: (options?: WsConnectOptions) => connectWs(app.url, options),
		idle: () => app.core.generations.idle(),
		stop,
		restart: async () => {
			await stop();
			await start();
		},
	} as TestApp;

	onTestFinished(async () => {
		await stop();
		await db.destroy().catch(() => {});
	});

	await start();
	return app;
}
