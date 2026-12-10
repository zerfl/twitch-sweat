import type { Meanings } from '../meanings.ts';
import type { Settings } from '../settings.ts';
import type { TwitchUser } from '../twitch.ts';

/** The Meaning of the Subject Name and the current Theme. Asked once, when the Generation is created, and stored on it. */
export type Interpretation = (
	subjectName: string,
	recipient: TwitchUser | null,
) => Promise<{ meaning: string | null; theme: string | null }>;

export function createInterpretation({
	meanings,
	settings,
}: {
	meanings: Meanings;
	settings: Settings;
}): Interpretation {
	return async (subjectName, recipient) => ({
		meaning: await meanings.find(subjectName, recipient),
		theme: await settings.theme(),
	});
}
