// Composition root: the only place that reads the environment and wires real adapters to the core.
import pino from 'pino';
import { startHttpServer } from './adapters/http/server.ts';
import { systemClock } from './adapters/system-clock.ts';
import { ConfigError, loadConfig, type Config } from './config.ts';
import { createCore } from './core/core.ts';
import type { Ports } from './core/ports.ts';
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

	// Real adapters for each port go here.
	const ports: Ports = { clock: systemClock };

	const core = createCore({ db, ports, logger });
	await core.start();
	// Driving adapters (Twitch EventSub, Discord) start here, after the core.
	const http = await startHttpServer({ core, port: config.HTTP_PORT, logger });
	logger.info('started');

	let stopping = false;
	const shutdown = async (signal: string) => {
		if (stopping) return;
		stopping = true;
		logger.info({ signal }, 'stopping');
		try {
			await http.close();
			await core.stop();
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
