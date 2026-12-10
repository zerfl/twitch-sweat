import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { expect, test } from 'vitest';

const SCRIPT = fileURLToPath(new URL('../src/scripts/twitch-authorize.ts', import.meta.url));

test('without a code the authorize script prints the URL that asks for the three chat scopes', async () => {
	const { stdout } = await promisify(execFile)(process.execPath, [SCRIPT], {
		env: { PATH: process.env.PATH ?? '', TWITCH_CLIENT_ID: 'my-client', TWITCH_CLIENT_SECRET: 'secret' },
	});

	const url = new URL(
		stdout
			.split('\n')
			.find((line) => line.includes('https://id.twitch.tv/'))!
			.trim(),
	);
	expect(url.origin + url.pathname).toBe('https://id.twitch.tv/oauth2/authorize');
	expect(Object.fromEntries(url.searchParams)).toEqual({
		response_type: 'code',
		client_id: 'my-client',
		redirect_uri: 'http://localhost:3000',
		scope: 'user:read:chat user:write:chat user:bot',
		force_verify: 'true',
	});
	expect(stdout).not.toContain('secret');
});

const run = async (env: Record<string, string>) => {
	try {
		await promisify(execFile)(process.execPath, [SCRIPT], { env: { PATH: process.env.PATH ?? '', ...env } });
		return { code: 0, stderr: '' };
	} catch (error) {
		const failed = error as { code: number; stderr: string };
		return { code: failed.code, stderr: failed.stderr };
	}
};

test('the authorize script names the environment keys that are missing or malformed', async () => {
	const missing = await run({ TWITCH_CLIENT_ID: 'my-client' });
	expect(missing.code).toBe(1);
	expect(missing.stderr).toContain('TWITCH_CLIENT_SECRET: missing');

	const malformed = await run({
		TWITCH_CLIENT_ID: 'my-client',
		TWITCH_CLIENT_SECRET: 'secret',
		TWITCH_REDIRECT_URI: 'not a url',
		DATABASE_URL: 'mysql://somewhere/else',
	});
	expect(malformed.code).toBe(1);
	expect(malformed.stderr).toContain('TWITCH_REDIRECT_URI:');
	expect(malformed.stderr).toContain('DATABASE_URL:');
	expect(malformed.stderr).not.toContain('missing');
});
