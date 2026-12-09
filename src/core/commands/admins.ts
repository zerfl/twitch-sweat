import type { BotAdmins } from '../bot-admins.ts';
import type { Command } from './command.ts';

const noSuchUser = (name: string) => `There is no Twitch user named ${name.replace(/^@/, '')}.`;

export function adminCommands(botAdmins: BotAdmins): Command[] {
	const addadmin: Command = {
		name: 'addadmin',
		permission: 'bot_admin',
		async run({ caller, args }) {
			const name = args.split(/\s+/)[0];
			if (!name) return `@${caller.displayName} Usage: !addadmin <name>`;
			const result = await botAdmins.add({ kind: 'twitch_user', user: caller }, name);
			switch (result.outcome) {
				case 'added':
					return `@${caller.displayName} ${result.user.displayName} is now a Bot Admin.`;
				case 'already_admin':
					return `@${caller.displayName} ${result.user.displayName} is already a Bot Admin.`;
				case 'unknown_user':
					return `@${caller.displayName} ${noSuchUser(name)}`;
				case 'not_allowed':
					return undefined;
			}
		},
	};

	const deladmin: Command = {
		name: 'deladmin',
		permission: 'broadcaster',
		async run({ caller, args }) {
			const name = args.split(/\s+/)[0];
			if (!name) return `@${caller.displayName} Usage: !deladmin <name>`;
			const result = await botAdmins.remove({ kind: 'twitch_user', user: caller }, name);
			switch (result.outcome) {
				case 'removed':
					return `@${caller.displayName} ${result.user.displayName} is no longer a Bot Admin.`;
				case 'not_admin':
					return `@${caller.displayName} ${result.user.displayName} is not a Bot Admin.`;
				case 'is_broadcaster':
					return `@${caller.displayName} The Broadcaster is always a Bot Admin.`;
				case 'unknown_user':
					return `@${caller.displayName} ${noSuchUser(name)}`;
				case 'not_allowed':
					return undefined;
			}
		},
	};

	return [addadmin, deladmin];
}
