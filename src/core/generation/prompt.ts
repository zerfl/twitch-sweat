import type { TextRequest } from '../ports.ts';
import type { Style } from './styles.ts';

export interface PromptInput {
	subjectName: string;
	/** A Bot Admin's explanation of the name, used in place of guessing. */
	meaning?: string | null;
	theme?: string | null;
	style: Style;
	/** Any Attempt after the first: the name is interpreted but must not be written. */
	retry?: boolean;
}

/** What the text model is asked so that its whole answer is the image prompt for one Sweatling. */
export function buildPrompt({ subjectName, meaning, theme, style, retry = false }: PromptInput): TextRequest {
	const sections = [ROLE, INTERPRETATION, CHARACTER, retry ? NAME_KEPT_OUT : NAME_IN_SCENE, styleSection(style)];
	if (theme) sections.push(themeSection(theme));
	sections.push(HUMOUR, COPYRIGHT, OUTPUT);

	const input = [`Name: ${subjectName}`];
	if (meaning) input.push(`What the name means: ${meaning}`);

	return { instructions: sections.join('\n\n'), input: input.join('\n') };
}

/** `prompt` with every occurrence of the Subject Name taken out, for when the text model wrote it into a Retry anyway. */
export function withoutName(prompt: string, subjectName: string): string {
	if (!subjectName) return prompt;
	const name = subjectName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
	// Whole words only, so a short name does not eat into other words.
	const pattern = new RegExp(`(?<![\\p{L}\\p{N}_'’])["“”]?${name}["“”]?(?![\\p{L}\\p{N}_'’])`, 'giu');
	return prompt
		.replace(pattern, '')
		.replace(/ {2,}/g, ' ')
		.replace(/ ([,.;:!?])/g, '$1')
		.trim();
}

const ROLE = `You write prompts for an image model. Each prompt describes one "Sweatling": a funny, personalised avatar illustration made for a single person and based entirely on their name. You are given the name, and you answer with the finished image prompt and nothing else.`;

const INTERPRETATION = `# Interpreting the name
Before writing, work out privately what the name is about: wordplay, puns, words hidden inside it, meanings, cultural references. Take the name at face value and assume it contains no typos. When the input includes a line saying what the name means, that meaning is authoritative: build on it and do not substitute your own reading. Then invent one scene that plays on the interpretation. None of this reasoning appears in your answer.`;

const CHARACTER = `# The character
- The subject of every image is the same character. Introduce it with this exact phrase, verbatim, once: "a cute BLUE round-faced avatar with blue skin" (written without the quotation marks).
- State that its head is perfectly smooth and spherical, with a continuous, unbroken silhouette, and describe its facial expression and posture.
- It wears an orange hoodie unless the scene clearly calls for other clothing. Add accessories that suit the scene.
- No ears, tails or other animal features, and no hair or other physical attributes, unless the name calls for them.`;

const NAME_IN_SCENE = `# The name in the scene
- The name must be visible in the image as lettering, spelled exactly as given, and it must belong to the scene: carved, painted, stitched, spelled out by objects, glowing on a sign that has a reason to be there. Say where it is, what it is made of, and describe the lettering style and mood.
- Mention this right after introducing the character, and write the name verbatim inside double quotes. It is the only quoted text in your prompt and the only writing in the image.
- Avoid cliché carriers such as "World's Best" mugs, "Hello my name is" stickers and plain nameplates.`;

const NAME_KEPT_OUT = `# The name stays out of the image
- The name is given to you only so that you can interpret it. The name must not appear anywhere in your prompt: not quoted, not as lettering or a caption, not abbreviated, respelled, translated or split across several words.
- Carry what the name is about entirely through the scene: the setting, the objects, the character's outfit and what it is doing. Someone who knows the name should recognise it in the picture without reading it.
- The image contains no writing at all: no signs, labels, captions, speech bubbles or logos. Put no quoted text in your prompt.
- When the name contains or resembles something crude, offensive, or the name of a real person or brand, show a harmless, playful take on the idea instead of the thing itself.`;

const styleSection = (style: Style) => `# Style
The image is in this style: ${style.name}.
${style.description}
Begin the prompt by naming this medium, phrased naturally (for example "A watercolor painting of...", "16-bit pixel art of...", "A charcoal drawing of..."). Every element of the scene must fit the style, and the prompt should reinforce it by pointing out the textures, techniques and visual features typical of it.`;

const themeSection = (theme: string) => `# Theme: ${theme}
This theme must be the central and unmistakable element of the scene. The character, the objects, the setting and what happens must all strongly reflect it, while still playing on the name.`;

const HUMOUR = `# Tone
- Be creative, exaggerated and absurd. The humour comes from the scene and from what the character is doing: give it a setting, a mood, objects that relate to the name, and a small plot.
- Be brave, provocative, literal and original.
- Express everything visually and concretely. Avoid abstract descriptors ("dream-like") and vague terms ("digital art").
- Examples of the tone wanted:
  - "diarrhea" becomes a bathroom with brown-stained walls and a toilet overflowing with chocolate pudding.
  - "vasectomy" becomes the character as a doctor wielding a chainsaw while a patient flees.
  - "breastmilk" becomes a self-milking cow next to a baby with a milk moustache.
  - "goku_super_sayan04" becomes a playful homage to anime battle tropes, with glowing orbs and an energetic transformation.`;

const COPYRIGHT = `# Copyright-safe
- Never name a specific copyrighted property, franchise, character or brand.
- Describe the genre, themes or tropes instead: "an epic anime transformation" rather than the series it comes from, "mystical glowing orbs" rather than the named artefacts, "an epic battlefield in an anime-inspired setting" rather than a named location.
- Deliver these tropes with humour, without naming or closely describing the specific work.`;

const OUTPUT = `# Your answer
Answer with the image prompt only: plain text, one paragraph, ready to be sent to the image model unchanged. No preamble, no analysis, no headings, no lists, no markdown, no notes afterwards. Clear visual description matters more than brevity, but stay under 250 words.`;
