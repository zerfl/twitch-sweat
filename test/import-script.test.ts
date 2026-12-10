import { execFile } from 'node:child_process';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { expect, test } from 'vitest';
import { readOldData } from '../src/adapters/old-data-files.ts';

const SCRIPT = fileURLToPath(new URL('../src/scripts/import.ts', import.meta.url));

const env = {
	PATH: process.env.PATH ?? '',
	// Nothing listens on port 1.
	DATABASE_URL: 'postgres://user:pass@127.0.0.1:1/none',
	TWITCH_BROADCASTER_ID: '1000',
	TWITCH_CLIENT_ID: 'client-id',
	TWITCH_CLIENT_SECRET: 'client-secret',
	CLOUDFLARE_ACCOUNT_ID: 'cf-account',
	CLOUDFLARE_API_TOKEN: 'cf-token',
};

async function run(args: string[], overrides: Record<string, string> = {}) {
	try {
		const { stdout, stderr } = await promisify(execFile)(process.execPath, [SCRIPT, ...args], {
			env: { ...env, ...overrides },
		});
		return { code: 0, stdout, stderr };
	} catch (error) {
		const failed = error as { code: number; stdout: string; stderr: string };
		return { code: failed.code, stdout: failed.stdout, stderr: failed.stderr };
	}
}

const oldDataDir = () => mkdtemp(join(tmpdir(), 'old-data-'));

test('the import script stops at a database it cannot use, before reading anything else', async () => {
	// The directory does not exist either: had the script gone past the database, it would say so.
	const result = await run(['/nonexistent/old-data', '--admins', 'someone', '--dry-run']);

	expect(result.code).toBe(1);
	expect(result.stderr).toContain('The database at DATABASE_URL is not usable');
	expect(result.stderr).not.toContain('/nonexistent/old-data');
	expect(result.stdout).toBe('');
});

test('without a data directory the import script explains its arguments', async () => {
	const result = await run([]);

	expect(result.code).toBe(1);
	expect(result.stderr).toContain('--admins');
	expect(result.stderr).toContain('--dry-run');
});

test('the import script names the environment keys it is missing', async () => {
	const result = await run([await oldDataDir()], { CLOUDFLARE_API_TOKEN: '', DATABASE_URL: '' });

	expect(result.code).toBe(1);
	expect(result.stderr).toContain('DATABASE_URL: missing');
	expect(result.stderr).toContain('CLOUDFLARE_API_TOKEN: missing');
});

test('the import script refuses a malformed environment key as the app does', async () => {
	const result = await run([await oldDataDir()], { TWITCH_BROADCASTER_ID: 'thebroadcaster' });

	expect(result.code).toBe(1);
	expect(result.stderr).toContain('TWITCH_BROADCASTER_ID: must be a numeric Twitch user ID');
});

test('the old bot’s files are read under their old names, and a missing one counts as empty', async () => {
	const dir = await oldDataDir();
	await writeFile(join(dir, 'ignore.json'), '["cheese_wizard"]');
	await writeFile(join(dir, 'meanings.json'), '{"cheese_wizard":"a wizard made of cheese"}');
	await writeFile(join(dir, 'bannedGifters.json'), '{"thebroadcaster":["big_spender"]}');

	expect(await readOldData(dir)).toEqual({
		data: {
			optOuts: ['cheese_wizard'],
			meanings: { cheese_wizard: 'a wizard made of cheese' },
			bannedGifters: { thebroadcaster: ['big_spender'] },
			themes: {},
		},
		missing: ['themes.json'],
	});
});

test('an old file in another shape is refused by name', async () => {
	const dir = await oldDataDir();
	await writeFile(join(dir, 'ignore.json'), '{"cheese_wizard":true}');

	await expect(readOldData(dir)).rejects.toThrow(/ignore\.json is not in the old bot's format/);
});

test('a data directory that does not exist is refused', async () => {
	await expect(readOldData('/nonexistent/old-data')).rejects.toThrow('/nonexistent/old-data is not a directory');
});
