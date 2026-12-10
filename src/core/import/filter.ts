import { bareName } from '../names.ts';
export type ImageVerdict =
	| {
			keep: true;
			/** As the old bot was given it. */
			subjectName: string;
			triggerKind: string;
			theme: string | null;
			/** Style keyword, lowercase. Null when the old bot picked one at random. */
			style: string | null;
	  }
	| { keep: false; reason: 'other_channel' | 'test' | 'no_name' };

const text = (value: unknown) => (typeof value === 'string' ? value.trim() : '');

/**
 * Decides from the metadata the old bot stored on a Cloudflare image whether it is one of this
 * Broadcaster's Sweatlings. Anything without the old `channel` key (the new bot's images included) is not.
 */
export function classifyImage(meta: unknown, broadcasterLogin: string): ImageVerdict {
	const fields: Record<string, unknown> = typeof meta === 'object' && meta !== null ? { ...meta } : {};

	const channel = text(fields.channel).replace(/^#/, '').toLowerCase();
	if (channel === '' || channel !== broadcasterLogin.toLowerCase()) return { keep: false, reason: 'other_channel' };

	const trigger = text(fields.trigger).toLowerCase();
	if (trigger === 'test' || text(fields.source).toLowerCase() === 'testing') return { keep: false, reason: 'test' };

	const subjectName = bareName(text(fields.target));
	if (subjectName === '') return { keep: false, reason: 'no_name' };

	return {
		keep: true,
		subjectName,
		// The old bot did not record which notice it was: `subscribing` and `gifting` are kept as they are.
		triggerKind: trigger === 'custom' ? 'manual' : trigger || 'unknown',
		theme: text(fields.theme) || null,
		style: text(fields.style).toLowerCase() || null,
	};
}
