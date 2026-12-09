import { expect, test } from 'vitest';
import { bootApp } from './harness/boot.ts';
import { BROADCASTER } from './harness/twitch.ts';

const viewer = { id: '2001', login: 'some_viewer', displayName: 'Some_Viewer' };

test('every command use is recorded with command, caller, time and whether it was permitted', async () => {
	const app = await bootApp();

	await app.twitch.say(BROADCASTER, '!ping');
	await app.fakes.clock.advance(5_000);
	await app.twitch.say(viewer, '!PING now');
	await app.twitch.say(viewer, '!myai');
	await app.twitch.say(viewer, 'just chatting');
	await app.twitch.say(viewer, '!nosuchcommand');

	const rows = await app.db.selectFrom('command_invocations').selectAll().orderBy('id').execute();
	expect(rows).toEqual([
		{
			id: 1,
			command: 'ping',
			source: 'twitch',
			caller_user_id: '1000',
			permitted: true,
			created_at: new Date('2026-01-01T00:00:00.000Z'),
		},
		{
			id: 2,
			command: 'ping',
			source: 'twitch',
			caller_user_id: '2001',
			permitted: false,
			created_at: new Date('2026-01-01T00:00:05.000Z'),
		},
		{
			id: 3,
			command: 'myai',
			source: 'twitch',
			caller_user_id: '2001',
			permitted: true,
			created_at: new Date('2026-01-01T00:00:05.000Z'),
		},
	]);
});

test('Twitch and Discord connects and disconnects are recorded', async () => {
	const app = await bootApp();

	await app.core.recordConnection({ service: 'twitch', event: 'connected' });
	await app.fakes.clock.advance(60_000);
	await app.core.recordConnection({ service: 'discord', event: 'connected' });
	await app.core.recordConnection({ service: 'twitch', event: 'disconnected', reason: 'socket closed' });

	const rows = await app.db.selectFrom('connection_events').selectAll().orderBy('id').execute();
	expect(rows).toEqual([
		{ id: 1, service: 'twitch', event: 'connected', reason: null, created_at: new Date('2026-01-01T00:00:00.000Z') },
		{ id: 2, service: 'discord', event: 'connected', reason: null, created_at: new Date('2026-01-01T00:01:00.000Z') },
		{
			id: 3,
			service: 'twitch',
			event: 'disconnected',
			reason: 'socket closed',
			created_at: new Date('2026-01-01T00:01:00.000Z'),
		},
	]);
});
