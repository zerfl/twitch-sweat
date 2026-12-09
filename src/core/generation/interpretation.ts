import type { Settings } from '../settings.ts';
import type { TwitchUser } from '../twitch.ts';

/** The Meaning of the Subject Name and the current Theme, looked up once per Generation. */
export type Interpretation = (
	subjectName: string,
	recipient: TwitchUser | null,
) => Promise<{ meaning: string | null; theme: string | null }>;

export function createInterpretation({ settings }: { settings: Settings }): Interpretation {
	return async () => ({ meaning: null, theme: await settings.theme() });
}
