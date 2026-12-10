// One-time authorization of the bot account. Run without arguments for instructions.
import { exchangeCode, getTokenInfo } from '@twurple/auth';
import { TWITCH_SCOPES } from '../adapters/twitch/twitch.ts';
import { systemClock } from '../adapters/system-clock.ts';
import { ConfigError, configSchema, loadEnv } from '../config.ts';
import { createTwitchTokenStore } from '../core/twitch-tokens.ts';
import { createDatabase } from '../db/database.ts';
import { migrateToLatest } from '../db/migrate.ts';

// Without DATABASE_URL the token is printed instead of stored.
const envSchema = configSchema
	.pick({ TWITCH_CLIENT_ID: true, TWITCH_CLIENT_SECRET: true, TWITCH_REDIRECT_URI: true, DATABASE_URL: true })
	.partial({ DATABASE_URL: true });
let env: ReturnType<typeof envSchema.parse>;
try {
	env = loadEnv(envSchema, process.env);
} catch (error) {
	if (!(error instanceof ConfigError)) throw error;
	console.error(error.message);
	process.exit(1);
}
const {
	TWITCH_CLIENT_ID: clientId,
	TWITCH_CLIENT_SECRET: clientSecret,
	TWITCH_REDIRECT_URI: redirectUri,
	DATABASE_URL: databaseUrl,
} = env;
const code = process.argv[2];

const db = databaseUrl ? createDatabase(databaseUrl) : undefined;
if (db) {
	// A code can be exchanged only once, so prove the database works before spending it.
	try {
		await migrateToLatest(db);
	} catch (error) {
		console.error(`The database at DATABASE_URL is not usable: ${error instanceof Error ? error.message : error}`);
		console.error('If it is not running, start it (`pnpm db:up` for local development), then run this again.');
		process.exit(1);
	}
}

if (!code) {
	const url = new URL('https://id.twitch.tv/oauth2/authorize');
	url.search = new URLSearchParams({
		response_type: 'code',
		client_id: clientId,
		redirect_uri: redirectUri,
		scope: TWITCH_SCOPES.join(' '),
		force_verify: 'true',
	}).toString();
	console.log(
		[
			`1. Make sure ${redirectUri} is a redirect URL of the Twitch application.`,
			'   (Set TWITCH_REDIRECT_URI to use another one.)',
			'2. Open this URL logged in as the BOT account and authorize:',
			'',
			`   ${url}`,
			'',
			'3. The browser lands on a page that may not load. Copy the `code` value from its address bar',
			'   and, within ten minutes, run this script again with the code as its argument.',
		].join('\n'),
	);
	await db?.destroy();
	process.exit(0);
}

const token = await exchangeCode(clientId, clientSecret, code, redirectUri);
const info = await getTokenInfo(token.accessToken, clientId);
console.log(`Authorized as ${info.userName} (${info.userId}) with scopes: ${info.scopes.join(' ')}`);

function printTokens(reason: string): void {
	console.log(`${reason} Put these in the environment of a fresh install:`);
	console.log(`TWITCH_ACCESS_TOKEN=${token.accessToken}`);
	console.log(`TWITCH_REFRESH_TOKEN=${token.refreshToken}`);
}

if (!db) {
	printTokens('DATABASE_URL is not set, so nothing was stored.');
	process.exit(0);
}

try {
	await createTwitchTokenStore(db, systemClock).save(token);
	console.log('Stored in the database. Restart the bot to use the new token.');
} catch (error) {
	console.error(`Storing the token failed: ${error instanceof Error ? error.message : error}`);
	printTokens('The token was not stored.');
	process.exitCode = 1;
} finally {
	await db.destroy();
}
