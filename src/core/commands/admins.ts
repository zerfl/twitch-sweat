import { adminChangeReply, type BotAdmins } from '../bot-admins.ts';
import type { TwitchUser } from '../twitch.ts';
import type { Command } from './command.ts';

export function adminCommands(botAdmins: BotAdmins): Command[] {
	const change =
		(command: string, apply: (caller: TwitchUser, name: string) => ReturnType<BotAdmins['add' | 'remove']>) =>
		async ({ caller, args }: Parameters<Command['run']>[0]) => {
			const name = args.split(/\s+/)[0];
			if (!name) return `@${caller.login} Usage: !${command} <name>`;
			const reply = adminChangeReply(await apply(caller, name), name);
			return reply && `@${caller.login} ${reply}`;
		};

	return [
		{
			name: 'addadmin',
			permission: 'bot_admin',
			run: change('addadmin', (caller, name) => botAdmins.add({ kind: 'twitch_user', user: caller }, name)),
		},
		{
			name: 'deladmin',
			permission: 'broadcaster',
			run: change('deladmin', (caller, name) => botAdmins.remove({ kind: 'twitch_user', user: caller }, name)),
		},
	];
}
