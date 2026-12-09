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
			return `@${caller.displayName} You will no longer receive AI sweatlings`;
		},
	};

	const yesai: Command = {
		name: 'yesai',
		permission: 'anyone',
		async run({ caller }) {
			await optOuts.remove(caller);
			return `@${caller.displayName} You will now receive AI sweatlings`;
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
		return words.length === 1 ? words[0]!.replace(/^@/, '') : undefined;
	};

	const bangifter: Command = {
		name: 'bangifter',
		permission: 'bot_admin',
		async run({ caller, args }) {
			const name = named(args);
			if (!name) return `@${caller.displayName} Please provide a username.`;
			const gifter = await twitchUsers.lookupByLogin(name.toLowerCase());
			if (!gifter) return `@${caller.displayName} There is no Twitch user named ${name}.`;
			await people.remember(gifter);
			await bannedGifters.add(gifter, caller);
			return `@${caller.displayName} Gifter ${gifter.displayName} banned. Sub gifts from this user will be ignored.`;
		},
	};

	const unbangifter: Command = {
		name: 'unbangifter',
		permission: 'bot_admin',
		async run({ caller, args }) {
			const name = named(args);
			if (!name) return `@${caller.displayName} Please provide a username.`;
			// A Banned Gifter whose account is gone is still found by the name they were last seen under.
			const gifter = await twitchUsers.lookupByLogin(name.toLowerCase());
			const removed = await bannedGifters.remove({ id: gifter?.id ?? null, login: name });
			return removed ? `@${caller.displayName} Gifter ${gifter?.displayName ?? name} unbanned.` : undefined;
		},
	};

	return [bangifter, unbangifter];
}
