import type { Command } from './command.ts';

export const myai: Command = {
	name: 'myai',
	permission: 'anyone',
	run: ({ caller }) =>
		`@${caller.login} Check your sweatlings at https://www.curvyspiderwife.com/user/${caller.login} or in Discord dnkLove`,
};
