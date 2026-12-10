// One-time import of the old bot's Sweatlings and settings. Run without arguments for usage.
import { parseArgs } from 'node:util';
import { createCloudflareImageListing } from '../adapters/cloudflare-image-listing.ts';
import { readOldData } from '../adapters/old-data-files.ts';
import { systemClock } from '../adapters/system-clock.ts';
import { createTwitchDirectory } from '../adapters/twitch/directory.ts';
import { ConfigError, configSchema, loadEnv } from '../config.ts';
import { formatSummary, runImport } from '../core/import/import.ts';
import { createDatabase } from '../db/database.ts';
import { migrateToLatest } from '../db/migrate.ts';

const USAGE = [
	'Usage: node src/scripts/import.ts <old-data-dir> [--admins login,login] [--broadcaster login] [--dry-run]',
	'',
	'  <old-data-dir>   directory holding the old ignore.json, meanings.json, bannedGifters.json and themes.json',
	'  --admins         the old TWITCH_ADMINS: logins to make Bot Admins',
	"  --broadcaster    the Broadcaster's login as the old bot knew it; default: the current login of TWITCH_BROADCASTER_ID",
	'  --dry-run        print what would be imported without writing it',
].join('\n');

const fail = (message: string): never => {
	console.error(message);
	process.exit(1);
};
const reason = (error: unknown) => (error instanceof Error ? error.message : String(error));

let args;
try {
	args = parseArgs({
		allowPositionals: true,
		options: {
			admins: { type: 'string', default: '' },
			broadcaster: { type: 'string' },
			'dry-run': { type: 'boolean', default: false },
		},
	});
} catch (error) {
	fail(`${reason(error)}\n\n${USAGE}`);
}
const { values, positionals } = args!;
if (positionals.length !== 1) fail(USAGE);

const envSchema = configSchema.pick({
	DATABASE_URL: true,
	TWITCH_BROADCASTER_ID: true,
	TWITCH_CLIENT_ID: true,
	TWITCH_CLIENT_SECRET: true,
	CLOUDFLARE_ACCOUNT_ID: true,
	CLOUDFLARE_API_TOKEN: true,
});
let env: ReturnType<typeof envSchema.parse>;
try {
	env = loadEnv(envSchema, process.env);
} catch (error) {
	if (!(error instanceof ConfigError)) throw error;
	fail(error.message);
}

// The database first: nothing is asked of Cloudflare or Twitch for a run that could not be stored.
const db = createDatabase(env!.DATABASE_URL);
try {
	await migrateToLatest(db);
} catch (error) {
	await db.destroy().catch(() => {});
	fail(
		`The database at DATABASE_URL is not usable: ${reason(error)}\n` +
			'If it is not running, start it (`pnpm db:up` for local development), then run this again.',
	);
}

try {
	const { data, missing } = await readOldData(positionals[0]!);
	for (const name of missing) console.log(`${name} not found in ${positionals[0]}: nothing imported from it.`);

	const summary = await runImport(
		{
			db,
			clock: systemClock,
			images: createCloudflareImageListing({
				accountId: env!.CLOUDFLARE_ACCOUNT_ID,
				apiToken: env!.CLOUDFLARE_API_TOKEN,
			}),
			twitch: createTwitchDirectory({ clientId: env!.TWITCH_CLIENT_ID, clientSecret: env!.TWITCH_CLIENT_SECRET }),
		},
		{
			broadcasterId: env!.TWITCH_BROADCASTER_ID,
			broadcasterLogin: values.broadcaster ?? null,
			oldData: data,
			adminLogins: values.admins.split(','),
			dryRun: values['dry-run'],
		},
	);
	console.log(formatSummary(summary));
} catch (error) {
	console.error(`Import failed, nothing was written: ${reason(error)}`);
	process.exitCode = 1;
} finally {
	await db.destroy();
}
