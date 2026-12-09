import type { Mute } from '../mute.ts';
import type { Command } from './command.ts';

export function muteCommands(mute: Mute): Command[] {
	return [
		{
			name: 'mute',
			permission: 'bot_admin',
			async run({ caller }) {
				await mute.set(true);
				return `@${caller.displayName} Muted. Sweatlings for subs are no longer announced in Twitch chat.`;
			},
		},
		{
			name: 'unmute',
			permission: 'bot_admin',
			async run({ caller }) {
				await mute.set(false);
				return `@${caller.displayName} Unmuted. Sweatlings for subs are announced in Twitch chat again.`;
			},
		},
	];
}
