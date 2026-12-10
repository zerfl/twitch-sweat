import { expect, test } from 'vitest';
import { classifyImage } from '../src/core/import/filter.ts';

const meta = {
	source: 'twitch',
	channel: 'thebroadcaster',
	target: 'Cheese_Wizard',
	trigger: 'subscribing',
	theme: '',
	style: null,
};

test('an image the old bot made for this Broadcaster is kept with its name, Theme and Style', () => {
	expect(classifyImage({ ...meta, trigger: 'custom', theme: 'pirates', style: 'Pixel' }, 'thebroadcaster')).toEqual({
		keep: true,
		subjectName: 'Cheese_Wizard',
		triggerKind: 'manual',
		theme: 'pirates',
		style: 'pixel',
	});
});

test('an empty Theme and a missing Style are imported as none', () => {
	expect(classifyImage(meta, 'thebroadcaster')).toEqual({
		keep: true,
		subjectName: 'Cheese_Wizard',
		triggerKind: 'subscribing',
		theme: null,
		style: null,
	});
	expect(classifyImage({ channel: 'thebroadcaster', target: 'x', trigger: 'gifting' }, 'thebroadcaster')).toEqual({
		keep: true,
		subjectName: 'x',
		triggerKind: 'gifting',
		theme: null,
		style: null,
	});
});

test('the channel is matched whatever its case', () => {
	expect(classifyImage({ ...meta, channel: 'TheBroadcaster' }, 'thebroadcaster')).toMatchObject({ keep: true });
});

test('a test image is skipped', () => {
	expect(classifyImage({ ...meta, trigger: 'test' }, 'thebroadcaster')).toEqual({ keep: false, reason: 'test' });
});

test('an image whose source is the old test harness is skipped whatever its trigger', () => {
	expect(classifyImage({ ...meta, source: 'testing', trigger: 'custom' }, 'thebroadcaster')).toEqual({
		keep: false,
		reason: 'test',
	});
});

test.for([
	['another channel', { ...meta, channel: 'someone_else' }],
	['no channel', { target: 'Cheese_Wizard', trigger: 'custom' }],
	['the new bot’s metadata', { generationId: 12 }],
	['no metadata', undefined],
	['metadata that is not an object', 'thebroadcaster'],
] as const)('an image with %s is skipped as not this Broadcaster’s', ([, value]) => {
	expect(classifyImage(value, 'thebroadcaster')).toEqual({ keep: false, reason: 'other_channel' });
});

test('an image without a name is skipped', () => {
	expect(classifyImage({ ...meta, target: '  ' }, 'thebroadcaster')).toEqual({ keep: false, reason: 'no_name' });
	expect(classifyImage({ channel: 'thebroadcaster', trigger: 'custom' }, 'thebroadcaster')).toEqual({
		keep: false,
		reason: 'no_name',
	});
});

test('an image without a trigger is kept as of unknown kind', () => {
	expect(classifyImage({ channel: 'thebroadcaster', target: 'x' }, 'thebroadcaster')).toMatchObject({
		keep: true,
		triggerKind: 'unknown',
	});
});
