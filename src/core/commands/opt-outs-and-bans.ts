import { bareName } from '../names.ts';
import type { PersonList } from '../person-list.ts';
import type { TwitchUsers } from '../ports.ts';
import type { People } from '../people.ts';
import type { Command } from './command.ts';

/** `!noai` and `!yesai`: the caller's own Opt-out. */
export function optOutCommands(optOuts: PersonList): Command[] {
	const noai: Command = {
		name: 'noai',
		permission: 'anyone',
		async run({ caller }) {
			await optOuts.add(caller, caller);
			return `@${caller.login} You will no longer receive AI sweatlings`;
		},
	};

	const yesai: Command = {
		name: 'yesai',
		permission: 'anyone',
		async run({ caller }) {
			await optOuts.remove(caller);
			return `@${caller.login} You will now receive AI sweatlings`;
		},
	};

	return [noai, yesai];
}

export interface BanCommandDeps {
	bannedGifters: PersonList;
	twitchUsers: TwitchUsers;
	people: People;
}

/** `!bangifter <name>` and `!unbangifter <name>`. */
export function banCommands({ bannedGifters, twitchUsers, people }: BanCommandDeps): Command[] {
	const named = (args: string) => {
		const words = args.split(/\s+/).filter(Boolean);
		return words.length === 1 ? bareName(words[0]!) : undefined;
	};

	const bangifter: Command = {
		name: 'bangifter',
		permission: 'bot_admin',
		async run({ caller, args }) {
			const name = named(args);
			if (!name) return `@${caller.login} Please provide a username.`;
			const gifter = await twitchUsers.lookupByLogin(name.toLowerCase());
			if (gifter) {
				await people.remember(gifter);
				await bannedGifters.add(gifter, caller);
			} else {
				// As the old bot did: any name can be banned, account or not.
				await bannedGifters.addName(name, caller);
			}
			return `@${caller.login} Gifter ${gifter?.displayName ?? name} banned. Sub gifts from this user will be ignored.`;
		},
	};

	const unbangifter: Command = {
		name: 'unbangifter',
		permission: 'bot_admin',
		async run({ caller, args }) {
			const name = named(args);
			if (!name) return `@${caller.login} Please provide a username.`;
			// A Banned Gifter whose account is gone is still found by the name they were last seen under.
			const gifter = await twitchUsers.lookupByLogin(name.toLowerCase());
			const removed = await bannedGifters.remove({ id: gifter?.id ?? null, login: name });
			return removed ? `@${caller.login} Gifter ${gifter?.displayName ?? name} unbanned.` : undefined;
		},
	};

	return [bangifter, unbangifter];
}
