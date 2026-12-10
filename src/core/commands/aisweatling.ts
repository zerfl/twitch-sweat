import { RecipientLookupError, type GenerationService, type Submission } from '../generation/service.ts';
import { optedOutReply } from '../announcer.ts';
import { bareName } from '../names.ts';
import type { Command } from './command.ts';

/** `!aisweatling <name> [style]`. The outcome is announced when the Generation ends. */
export function aisweatling(generations: GenerationService): Command {
	return {
		name: 'aisweatling',
		permission: 'bot_admin',
		async run({ caller, args }) {
			const [typed = '', style] = args.split(/\s+/);
			const name = bareName(typed);
			if (!name) return undefined;
			let submission: Submission;
			try {
				submission = await generations.submit({
					kind: 'manual',
					source: 'twitch',
					name,
					style: style ?? null,
					requester: caller,
				});
			} catch (err) {
				if (!(err instanceof RecipientLookupError)) throw err;
				return `Sorry, ${caller.login}, I couldn't check ${err.subjectName} with Twitch just now. Please try again.`;
			}
			if (submission.status === 'skipped') {
				return optedOutReply(caller.login, name);
			}
			return undefined;
		},
	};
}
