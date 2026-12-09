import type { GenerationService } from '../generation/service.ts';
import type { Command } from './command.ts';

/** `!aisweatling <name> [style]`. The outcome is announced when the Generation ends. */
export function aisweatling(generations: GenerationService): Command {
	return {
		name: 'aisweatling',
		permission: 'bot_admin',
		async run({ caller, args }) {
			const [name, style] = args.split(/\s+/);
			if (!name) return undefined;
			const submission = await generations.submit({
				kind: 'manual',
				source: 'twitch',
				name,
				style: style ?? null,
				requester: caller,
			});
			if (submission.status === 'skipped') {
				return `@${caller.displayName} ${name.replace(/^@/, '')} does not partake in ai sweatlings.`;
			}
			return undefined;
		},
	};
}
