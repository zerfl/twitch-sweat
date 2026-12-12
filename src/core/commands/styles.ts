import { styleChangeReply, stylesInUseReply, type Styles } from '../styles.ts';
import type { Command } from './command.ts';

export function styleCommands(styles: Styles): Command[] {
	const change = (name: string, apply: (keyword: string) => ReturnType<Styles['retire']>): Command => ({
		name,
		permission: 'bot_admin',
		async run({ caller, args }) {
			const keyword = args.split(/\s+/)[0];
			if (!keyword) return `@${caller.login} Usage: !${name} <style>`;
			return `@${caller.login} ${styleChangeReply(await apply(keyword), keyword)}`;
		},
	});

	const aistyles: Command = {
		name: 'aistyles',
		permission: 'bot_admin',
		run: async ({ caller }) => `@${caller.login} ${stylesInUseReply(await styles.keywordsInUse())}`,
	};

	return [change('airetirestyle', styles.retire), change('aiunretirestyle', styles.unretire), aistyles];
}
