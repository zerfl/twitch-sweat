import type { BotAdmins } from '../bot-admins.ts';
import type { GenerationService } from '../generation/service.ts';
import type { Permissions } from '../permissions.ts';
import type { ChatMessage } from '../twitch.ts';
import { adminCommands } from './admins.ts';
import { aisweatling } from './aisweatling.ts';
import type { Command } from './command.ts';
import { ping, quack, say, uguu } from './fun.ts';
import { myai } from './myai.ts';
import type { Mute } from '../mute.ts';
import { muteCommands } from './mute.ts';

export interface CommandDeps {
	permissions: Permissions;
	botAdmins: BotAdmins;
	generations: GenerationService;
	mute: Mute;
}

/** Runs the command a chat message invokes, if there is one and the chatter may run it, and returns its reply. */
export type ChatCommandRunner = (message: ChatMessage) => Promise<string | undefined>;

export function createChatCommands({ permissions, botAdmins, generations, mute }: CommandDeps): ChatCommandRunner {
	// Every chat command. Add new ones here.
	const commands: Command[] = [myai, ping, say, uguu, quack, ...adminCommands(botAdmins), aisweatling(generations)];
	commands.push(...muteCommands(mute));
	const byName = new Map(commands.map((command) => [command.name, command]));

	return async (message) => {
		const match = /^!(\S+)\s*(.*)$/s.exec(message.text.trim());
		const command = match && byName.get(match[1]!.toLowerCase());
		if (!command) return undefined;
		if (!(await permissions.allows(command.permission, message.chatter))) return undefined;
		return command.run({ caller: message.chatter, args: match[2]! });
	};
}
