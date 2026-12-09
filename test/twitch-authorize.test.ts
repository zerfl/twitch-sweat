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
