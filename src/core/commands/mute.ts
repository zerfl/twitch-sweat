import type { Settings } from '../settings.ts';
import type { Command } from './command.ts';

export function muteCommands(settings: Settings): Command[] {
	return [
		{
			name: 'aimute',
			permission: 'bot_admin',
			async run({ caller }) {
				await settings.setMuted(true);
				return `@${caller.login} Muted. Sweatlings for subs are no longer announced in Twitch chat.`;
			},
		},
		{
			name: 'aiunmute',
			permission: 'bot_admin',
			async run({ caller }) {
				await settings.setMuted(false);
				return `@${caller.login} Unmuted. Sweatlings for subs are announced in Twitch chat again.`;
			},
		},
	];
}
