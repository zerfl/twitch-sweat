import type { Settings } from '../settings.ts';
import type { Command } from './command.ts';

export function themeCommands(settings: Settings): Command[] {
	const settheme: Command = {
		name: 'settheme',
		permission: 'bot_admin',
		async run({ caller, args }) {
			if (!args) return `@${caller.displayName} Please provide a theme.`;
			await settings.setTheme(args);
			return `@${caller.displayName} Theme set to: ${args}`;
		},
	};

	const deltheme: Command = {
		name: 'deltheme',
		permission: 'bot_admin',
		async run({ caller }) {
			await settings.setTheme(null);
			return `@${caller.displayName} Theme removed.`;
		},
	};

	const gettheme: Command = {
		name: 'gettheme',
		permission: 'anyone',
		async run({ caller }) {
			const theme = await settings.theme();
			return theme ? `@${caller.displayName} Current theme: ${theme}` : `@${caller.displayName} No theme set.`;
		},
	};

	return [settheme, deltheme, gettheme];
}
