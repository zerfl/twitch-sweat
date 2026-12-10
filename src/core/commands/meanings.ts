import { bareName } from '../names.ts';
import type { Meanings } from '../meanings.ts';
import type { Command } from './command.ts';

export function meaningCommands(meanings: Meanings): Command[] {
	const setmeaning: Command = {
		name: 'setmeaning',
		permission: 'bot_admin',
		async run({ caller, args }) {
			const match = /^(\S+)\s+(.+)$/s.exec(args);
			if (!match) return `@${caller.login} Please provide a username and a meaning.`;
			const [, name, meaning] = match;
			await meanings.set(name!, meaning!, caller);
			return `@${caller.login} Meaning for ${bareName(name!)} set.`;
		},
	};

	const delmeaning: Command = {
		name: 'delmeaning',
		permission: 'bot_admin',
		async run({ caller, args }) {
			if (!/^\S+$/.test(args)) return `@${caller.login} Please provide a username.`;
			const removed = await meanings.remove(args);
			return `@${caller.login} Meaning for ${bareName(args)} ${removed ? 'removed' : 'not found'}.`;
		},
	};

	const getmeaning: Command = {
		name: 'getmeaning',
		permission: 'anyone',
		async run({ caller, args }) {
			if (!/^\S+$/.test(args)) return `@${caller.login} Please provide a username.`;
			// A name without a Meaning means itself, as the old bot answered.
			const meaning = (await meanings.get(args)) ?? bareName(args);
			return `@${caller.login} ${bareName(args)} means '${meaning}' dnkNoted`;
		},
	};

	return [setmeaning, delmeaning, getmeaning];
}
