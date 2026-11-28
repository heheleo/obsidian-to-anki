import { expect, test } from 'bun:test';
import { replaceBlockBody, updateBlockFields } from '../../src/parser/block-edit';

test('updates fields while preserving metadata and multiline values', () => {
	const body = [
		'model: Cloze',
		'deck: Languages::Japanese',
		'tags: [jp, verbs]',
		'Text: The capital is {Canberra}.',
		'Back Extra: old',
	].join('\n');
	const next = updateBlockFields(body, {
		Text: 'The capital is {Canberra}.\\n\n\nA second paragraph.',
		'Back Extra': 'new',
	});
	const parsed = Bun.YAML.parse(next) as Record<string, unknown>;
	expect(parsed.model).toBe('Cloze');
	expect(parsed.deck).toBe('Languages::Japanese');
	expect(parsed.tags).toEqual(['jp', 'verbs']);
	expect(parsed.Text).toBe('The capital is {Canberra}.\\n\n\nA second paragraph.');
	expect(parsed['Back Extra']).toBe('new');
});


test('replaces only a validated block body', () => {
	const text = ['# Notes', '```anki', 'Front: old', '```', 'Tail'].join('\n');
	const next = replaceBlockBody(text, 2, 4, 'Front: new\nBack: value');
	expect(next).toBe(
		['# Notes', '```anki', 'Front: new', 'Back: value', '```', 'Tail'].join('\n'),
	);
});

test('refuses a range that is not an anki block', () => {
	expect(() => replaceBlockBody('text\n', 1, 2, 'x')).toThrow('closing fence');
});


test('rejects a non-mapping block body', () => {
	expect(() => updateBlockFields('[]', {})).toThrow('YAML mapping');
});

test('rejects an invalid block range', () => {
	expect(() => replaceBlockBody('```anki\n```', 1, 1, '')).toThrow(
		'Invalid anki block range',
	);
});

test('rejects a range with a non-anki opening fence', () => {
	expect(() => replaceBlockBody('text\n```', 1, 2, 'x')).toThrow(
		'opening fence',
	);
});


test('refuses to replace a block that changed since it was opened', () => {
	const text = ['```anki', 'Front: changed', '```'].join('\n');
	expect(() => replaceBlockBody(text, 1, 3, 'Front: new', 'Front: old')).toThrow(
		'Card changed',
	);
});
