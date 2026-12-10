import { expect, test } from 'vitest';
import { buildPrompt } from '../src/core/generation/prompt.ts';

const style = { name: 'charcoal drawing', keyword: 'charcoal', description: 'Monochromatic shading with rough lines.' };

test('the text model is given the Subject Name, the Style, and told to work the name into the scene', () => {
	const { instructions, input } = buildPrompt({ subjectName: 'Cheese_Wizard', style });

	expect(input).toBe('Name: Cheese_Wizard');
	expect(instructions).toContain('charcoal drawing');
	expect(instructions).toContain('Monochromatic shading with rough lines.');
	expect(instructions).toContain('The name must be visible in the image as lettering');
	expect(instructions).toContain('a cute BLUE round-faced avatar with blue skin');
	expect(instructions).not.toContain('# Theme');
});

test('a Meaning is passed along with the name', () => {
	const { input } = buildPrompt({ subjectName: 'xqzt', meaning: 'short for exquisite', style });

	expect(input).toBe('Name: xqzt\nWhat the name means: short for exquisite');
});

test('a Retry still passes the name and Meaning for interpretation but forbids writing the name', () => {
	const { instructions, input } = buildPrompt({
		subjectName: 'xqzt',
		meaning: 'short for exquisite',
		theme: 'Halloween',
		style,
		retry: true,
	});

	expect(input).toBe('Name: xqzt\nWhat the name means: short for exquisite');
	expect(instructions).toContain('The name must not appear anywhere in your prompt');
	expect(instructions).not.toContain('The name must be visible in the image as lettering');
	expect(instructions).not.toContain('write the name verbatim');
	expect(instructions).toContain('charcoal drawing');
	expect(instructions).toContain('# Theme: Halloween');
});

test('a Theme gets its own section', () => {
	const { instructions } = buildPrompt({ subjectName: 'Bob', theme: 'Halloween', style });

	expect(instructions).toContain('# Theme: Halloween');
});

test('a Retry keeps the tone guidance and adds no rule beyond keeping the name out', () => {
	const first = buildPrompt({ subjectName: 'xqzt', style }).instructions;
	const retry = buildPrompt({ subjectName: 'xqzt', style, retry: true }).instructions;

	expect(retry).toContain('Be brave, provocative, literal and original.');
	expect(retry).not.toMatch(/harmless|playful take|crude|offensive|real person/i);
	expect(retry).not.toMatch(/no writing at all|no quoted text/i);
	// Apart from the section about the name, a Retry is told exactly what a first Attempt is told.
	const withoutNameSection = (instructions: string) => instructions.replace(/# The name[^#]*/, '');
	expect(withoutNameSection(retry)).toBe(withoutNameSection(first));
});

test('nothing forbids other writing in the image, and only titles of copyrighted works are off limits', () => {
	const { instructions } = buildPrompt({ subjectName: 'xqzt', style });

	expect(instructions).not.toContain('the only writing in the image');
	expect(instructions).not.toMatch(/character or brand/);
	expect(instructions).toContain('"Super Saiyan"');
});
