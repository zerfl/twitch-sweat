import type { BotAdmins } from '../bot-admins.ts';
import type { GenerationService } from '../generation/service.ts';
import type { Permissions } from '../permissions.ts';
import type { ChatMessage } from '../twitch.ts';
import { adminCommands } from './admins.ts';
import { aisweatling } from './aisweatling.ts';
import type { Command } from './command.ts';
import { ping, quack, say, uguu } from './fun.ts';
import { myai } from './myai.ts';
import type { Meanings } from '../meanings.ts';
import type { Settings } from '../settings.ts';
import { meaningCommands } from './meanings.ts';
import { themeCommands } from './theme.ts';
import { banCommands, optOutCommands } from './opt-outs-and-bans.ts';
import type { People } from '../people.ts';
import type { PersonList } from '../person-list.ts';
import type { TwitchUsers } from '../ports.ts';
import { muteCommands } from './mute.ts';
import type { Styles } from '../styles.ts';
import { styleCommands } from './styles.ts';
import type { CommandInvocations } from '../command-invocations.ts';

export interface CommandDeps {
	permissions: Permissions;
	botAdmins: BotAdmins;
	generations: GenerationService;
	settings: Settings;
	meanings: Meanings;
	optOuts: PersonList;
	bannedGifters: PersonList;
	twitchUsers: TwitchUsers;
	people: People;
	commandInvocations: CommandInvocations;
	styles: Styles;
}

/** Runs the command a chat message invokes, if there is one and the chatter may run it, and returns its reply. */
export type ChatCommandRunner = (message: ChatMessage) => Promise<string | undefined>;

export function createChatCommands(deps: CommandDeps): ChatCommandRunner {
	const { permissions, botAdmins, generations } = deps;
	// Every chat command. Add new ones here.
	const commands: Command[] = [
		myai,
		ping,
		say,
		uguu,
		quack,
		...adminCommands(botAdmins),
		aisweatling(generations),
		...optOutCommands(deps.optOuts),
		...banCommands(deps),
		...themeCommands(deps.settings),
		...meaningCommands(deps.meanings),
		...muteCommands(deps.settings),
		...styleCommands(deps.styles),
	];
	const byName = new Map(commands.map((command) => [command.name, command]));

	return async (message) => {
		const match = /^!(\S+)\s*(.*)$/s.exec(message.text.trim());
		const command = match && byName.get(match[1]!.toLowerCase());
		if (!command) return undefined;
		const permitted = await permissions.allows(command.permission, message.chatter);
		await deps.commandInvocations.record({
			command: command.name,
			source: 'twitch',
			callerUserId: message.chatter.id,
			callerLogin: message.chatter.login,
			callerDiscordId: null,
			permitted,
		});
		if (!permitted) return undefined;
		return command.run({ caller: message.chatter, args: match[2]! });
	};
}
