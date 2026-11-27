import { describe, expect, test } from 'bun:test';
import { parse as parseYaml } from 'yaml';
import { parseNoteFile } from '../../src/parser/parse-note';
import type { NoteTypeInfo } from '../../src/parser/validate';

const noteTypes = new Map<string, NoteTypeInfo>([
	[
		'Basic',
		{ name: 'Basic', kind: 'normal', fields: ['Front', 'Back'], clozeField: null },
	],
	[
		'Cloze',
		{
			name: 'Cloze',
			kind: 'cloze',
			fields: ['Text', 'Back Extra'],
			clozeField: 'Text',
		},
	],
]);

const ctx = {
	sourcePath: 'Notes/Cards.md',
	defaults: { deck: 'Default', model: 'Basic', tags: [] },
	noteTypes,
	parseYaml,
};

describe('parseNoteFile', () => {
	test('parses a basic block with defaults and line numbers', async () => {
		const text = '# Notes\n\n```anki\nFront: 猫\nBack: cat\n```\n';
		const result = await parseNoteFile(text, ctx);
		expect(result.issues).toEqual([]);
		expect(result.cards).toHaveLength(1);
		expect(result.cards[0]).toMatchObject({
			model: 'Basic',
			deck: 'Default',
			kind: 'normal',
			fields: { Front: '猫', Back: 'cat' },
			lineStart: 3,
		});
	});

	test('applies frontmatter defaults and per-block overrides', async () => {
		const text = [
			'---',
			'anki:',
			'  deck: Languages',
			'  model: Basic',
			'  tags: [jp]',
			'---',
			'```anki',
			'tags: [verbs]',
			'Front: 食べる',
			'Back: eat',
			'```',
		].join('\n');
		const result = await parseNoteFile(text, {
			...ctx,
			defaults: { deck: 'Default', model: 'Basic', tags: [] },
		});
		expect(result.cards[0]).toMatchObject({
			deck: 'Languages',
			tags: ['jp', 'verbs'],
		});
	});

	test('compiles cloze shorthand and defaults omitted fields to empty', async () => {
		const text = '```anki\nmodel: Cloze\nText: The capital is {Canberra}.\n```';
		const result = await parseNoteFile(text, ctx);
		expect(result.issues).toEqual([]);
		expect(result.cards[0]).toMatchObject({
			kind: 'cloze',
			fields: {
				Text: 'The capital is {{c1::Canberra}}.',
				'Back Extra': '',
			},
			rawFields: { Text: 'The capital is {Canberra}.' },
		});
	});

	test('reports a missing model and unknown fields without creating a card', async () => {
		const missing = await parseNoteFile(
			'```anki\nmodel: Nope\nFront: x\n```',
			ctx,
		);
		expect(missing.cards).toHaveLength(0);
		expect(missing.fullyValid).toBe(false);

		const unknown = await parseNoteFile(
			'```anki\nFront: x\nBack: y\nNope: z\n```',
			ctx,
		);
		expect(unknown.cards).toHaveLength(0);
		expect(unknown.issues[0]?.message).toContain('Nope');
	});

	test('reports invalid YAML and never throws', async () => {
		const result = await parseNoteFile('```anki\nFront: [\n```', ctx);
		expect(result.cards).toHaveLength(0);
		expect(result.issues).toHaveLength(1);
		expect(result.fullyValid).toBe(false);
	});
});
