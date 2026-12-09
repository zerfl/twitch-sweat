import { expect, test } from 'vitest';
import { bootApp } from './harness/boot.ts';

const seed = { accessToken: 'env-access', refreshToken: 'env-refresh' };
const refreshed = {
	accessToken: 'new-access',
	refreshToken: 'new-refresh',
	scope: ['user:bot', 'user:read:chat', 'user:write:chat'],
	expiresIn: 14_400,
	obtainmentTimestamp: 1_767_225_600_000,
};

test('on first start the token comes from the environment and is due for a refresh', async () => {
	const app = await bootApp();

	expect(await app.core.twitchTokens.load(seed)).toEqual({
		accessToken: 'env-access',
		refreshToken: 'env-refresh',
		scope: [],
		expiresIn: 0,
		obtainmentTimestamp: 0,
	});
});

test('a refreshed token is stored and used from then on, across restarts, whatever the environment says', async () => {
	const app = await bootApp();
	await app.core.twitchTokens.load(seed);

	await app.core.twitchTokens.save(refreshed);
	await app.restart();

	expect(await app.core.twitchTokens.load({ accessToken: 'other-access', refreshToken: 'other-refresh' })).toEqual(
		refreshed,
	);
	expect(await app.db.selectFrom('twitch_tokens').select('refresh_token').execute()).toEqual([
		{ refresh_token: 'new-refresh' },
	]);
});

test('the environment seeds the table only once', async () => {
	const app = await bootApp();
	await app.core.twitchTokens.load(seed);
	await app.restart();

	const loaded = await app.core.twitchTokens.load({ accessToken: 'other-access', refreshToken: 'other-refresh' });

	expect(loaded.refreshToken).toBe('env-refresh');
});
