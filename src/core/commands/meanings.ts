import type { Meanings } from '../meanings.ts';
import type { Command } from './command.ts';

const shown = (name: string) => name.replace(/^@/, '');

export function meaningCommands(meanings: Meanings): Command[] {
	const setmeaning: Command = {
		name: 'setmeaning',
		permission: 'bot_admin',
		async run({ caller, args }) {
			const match = /^(\S+)\s+(.+)$/s.exec(args);
			if (!match) return `@${caller.displayName} Please provide a username and a meaning.`;
			const [, name, meaning] = match;
			await meanings.set(name!, meaning!, caller);
			return `@${caller.displayName} Meaning for ${shown(name!)} set.`;
		},
	};

	const delmeaning: Command = {
		name: 'delmeaning',
		permission: 'bot_admin',
		async run({ caller, args }) {
			if (!/^\S+$/.test(args)) return `@${caller.displayName} Please provide a username.`;
			const removed = await meanings.remove(args);
			return `@${caller.displayName} Meaning for ${shown(args)} ${removed ? 'removed' : 'not found'}.`;
		},
	};

	const getmeaning: Command = {
		name: 'getmeaning',
		permission: 'anyone',
		async run({ caller, args }) {
			if (!/^\S+$/.test(args)) return `@${caller.displayName} Please provide a username.`;
			// A name without a Meaning means itself, as the old bot answered.
			const meaning = (await meanings.get(args)) ?? shown(args);
			return `@${caller.displayName} ${shown(args)} means '${meaning}' dnkNoted`;
		},
	};

	return [setmeaning, delmeaning, getmeaning];
}
