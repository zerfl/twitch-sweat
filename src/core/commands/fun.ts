import type { Command } from './command.ts';

export const ping: Command = {
	name: 'ping',
	permission: 'bot_admin',
	run: ({ caller }) => `@${caller.displayName} pong`,
};

export const say: Command = {
	name: 'say',
	permission: 'bot_admin',
	run: ({ args }) => args || undefined,
};

// The bot types these so another bot in the channel answers.
export const uguu: Command = { name: 'uguu', permission: 'bot_admin', run: () => '!uguu' };
export const quack: Command = { name: 'quack', permission: 'bot_admin', run: () => '!quack' };
