import { expect, test } from 'vitest';
import { buildPrompt, withoutName } from '../src/core/generation/prompt.ts';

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

test('the name is taken out of a prompt wherever it stands alone, whatever its case or quoting', () => {
	expect(withoutName('A cartoon of an avatar holding a sign reading "ART", art supplies around.', 'Art')).toBe(
		'A cartoon of an avatar holding a sign reading, supplies around.',
	);
	expect(withoutName('An avatar who is c++ (really) tired', 'C++ (really)')).toBe('An avatar who is tired');
});

test('a Theme gets its own section', () => {
	const { instructions } = buildPrompt({ subjectName: 'Bob', theme: 'Halloween', style });

	expect(instructions).toContain('# Theme: Halloween');
});
