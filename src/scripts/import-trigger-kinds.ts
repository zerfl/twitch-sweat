// One-time: gives imported Sweatlings their real Trigger kind from the old bot's log. Run without arguments for usage.
import { createReadStream } from 'node:fs';
import { createInterface } from 'node:readline';
import { parseArgs } from 'node:util';
import { ConfigError, configSchema, loadEnv } from '../config.ts';
import { createLogReader, formatTriggerKindSummary, importTriggerKinds } from '../core/import/log-trigger-kinds.ts';
import { createDatabase } from '../db/database.ts';
import { migrateToLatest } from '../db/migrate.ts';

const USAGE = [
	'Usage: node src/scripts/import-trigger-kinds.ts <log.txt> --broadcaster <login> [--dry-run]',
	'',
	"  <log.txt>        the old bot's log file",
	"  --broadcaster    the Broadcaster's login as the old bot logged it",
	'  --dry-run        print what would change without writing it',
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
		options: { broadcaster: { type: 'string' }, 'dry-run': { type: 'boolean', default: false } },
	});
} catch (error) {
	fail(`${reason(error)}\n\n${USAGE}`);
}
const { values, positionals } = args!;
if (positionals.length !== 1 || !values.broadcaster) fail(USAGE);

let env: { DATABASE_URL: string };
try {
	env = loadEnv(configSchema.pick({ DATABASE_URL: true }), process.env);
} catch (error) {
	if (!(error instanceof ConfigError)) throw error;
	fail(error.message);
}

const db = createDatabase(env!.DATABASE_URL);
try {
	await migrateToLatest(db);
} catch (error) {
	await db.destroy().catch(() => {});
	fail(`The database at DATABASE_URL is not usable: ${reason(error)}`);
}

try {
	const reader = createLogReader(values.broadcaster!);
	for await (const line of createInterface({ input: createReadStream(positionals[0]!, 'utf8'), crlfDelay: Infinity })) {
		reader.line(line);
	}
	const summary = await importTriggerKinds(db, reader.uploads(), { dryRun: values['dry-run'] });
	console.log(formatTriggerKindSummary(summary));
} catch (error) {
	console.error(`Import failed, nothing was written: ${reason(error)}`);
	process.exitCode = 1;
} finally {
	await db.destroy();
}
