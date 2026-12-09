import type { Permissions } from '../permissions.ts';
import type { ChatMessage } from '../twitch.ts';
import type { Command } from './command.ts';
import { ping, quack, say, uguu } from './fun.ts';
import { myai } from './myai.ts';

// Every chat command. Add new ones here.
const commands: Command[] = [myai, ping, say, uguu, quack];

const byName = new Map(commands.map((command) => [command.name, command]));

/** Runs the command `message` invokes, if there is one and the chatter may run it, and returns its reply. */
export async function runChatCommand(message: ChatMessage, permissions: Permissions): Promise<string | undefined> {
	const match = /^!(\S+)\s*(.*)$/s.exec(message.text.trim());
	const command = match && byName.get(match[1]!.toLowerCase());
	if (!command) return undefined;
	if (!(await permissions.allows(command.permission, message.chatter))) return undefined;
	return command.run({ caller: message.chatter, args: match[2]! });
}
