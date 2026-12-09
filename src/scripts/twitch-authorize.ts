// One-time authorization of the bot account. Run without arguments for instructions.
import { exchangeCode, getTokenInfo } from '@twurple/auth';
import { TWITCH_SCOPES } from '../adapters/twitch/twitch.ts';
import { systemClock } from '../adapters/system-clock.ts';
import { createTwitchTokenStore } from '../core/twitch-tokens.ts';
import { createDatabase } from '../db/database.ts';
import { migrateToLatest } from '../db/migrate.ts';

const clientId = process.env.TWITCH_CLIENT_ID;
const clientSecret = process.env.TWITCH_CLIENT_SECRET;
const redirectUri = process.env.TWITCH_REDIRECT_URI ?? 'http://localhost:3000';
const code = process.argv[2];

if (!clientId || !clientSecret) {
	console.error('TWITCH_CLIENT_ID and TWITCH_CLIENT_SECRET must be set.');
	process.exit(1);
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
	process.exit(0);
}

const token = await exchangeCode(clientId, clientSecret, code, redirectUri);
const info = await getTokenInfo(token.accessToken, clientId);
console.log(`Authorized as ${info.userName} (${info.userId}) with scopes: ${info.scopes.join(' ')}`);

const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) {
	console.log('DATABASE_URL is not set, so nothing was stored. Put these in the environment of a fresh install:');
	console.log(`TWITCH_ACCESS_TOKEN=${token.accessToken}`);
	console.log(`TWITCH_REFRESH_TOKEN=${token.refreshToken}`);
	process.exit(0);
}

const db = createDatabase(databaseUrl);
try {
	await migrateToLatest(db);
	await createTwitchTokenStore(db, systemClock).save(token);
	console.log('Stored in the database. Restart the bot to use the new token.');
} finally {
	await db.destroy();
}
