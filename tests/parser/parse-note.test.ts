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
			clozeField: null,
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
		});
	});

	test('records the resolved cloze field when it is not first', async () => {
		const backFirst = new Map(noteTypes);
		backFirst.set('ClozeBackFirst', {
			name: 'ClozeBackFirst',
			kind: 'cloze',
			fields: ['Back Extra', 'Text'],
			clozeField: 'Text',
		});
		const result = await parseNoteFile(
			'```anki\nmodel: ClozeBackFirst\nText: The capital is {Canberra}.\nBack Extra: extra\n```',
			{ ...ctx, noteTypes: backFirst },
		);

		expect(result.issues).toEqual([]);
		expect(result.cards[0]).toMatchObject({
			kind: 'cloze',
			clozeField: 'Text',
			fields: {
				Text: 'The capital is {{c1::Canberra}}.',
				'Back Extra': 'extra',
			},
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

	test('associates an ID comment after the closing fence', async () => {
		const id = '550e8400-e29b-41d4-a716-446655440000';
		const text = [
			'```anki',
			'Front: 猫',
			'Back: cat',
			'```',
			`<!-- anki-card: ${id} -->`,
			'',
		].join('\n');
		const result = await parseNoteFile(text, ctx);
		expect(result.cards[0]?.sourceId).toBe(id);
		expect(result.cards[0]?.lineEnd).toBe(4);
	});

	test('rejects duplicate IDs in one file', async () => {
		const id = '550e8400-e29b-41d4-a716-446655440000';
		const block = (front: string) =>
			[
				'```anki',
				`Front: ${front}`,
				'Back: x',
				'```',
				`<!-- anki-card: ${id} -->`,
			].join('\n');
		const result = await parseNoteFile(`${block('a')}\n\n${block('b')}`, ctx);
		expect(result.fullyValid).toBe(false);
		expect(
			result.issues.some((issue) => issue.message.includes('Duplicate')),
		).toBe(true);
	});

	test('finds an ID comment after up to two blank lines', async () => {
		const id = '550e8400-e29b-41d4-a716-446655440000';
		const text = [
			'```anki',
			'Front: 猫',
			'Back: cat',
			'```',
			'',
			'',
			`<!-- anki-card: ${id} -->`,
		].join('\n');
		const result = await parseNoteFile(text, ctx);
		expect(result.cards[0]?.sourceId).toBe(id);
	});

	test('rejects a malformed ID comment', async () => {
		const result = await parseNoteFile(
			'```anki\nFront: x\nBack: y\n```\n<!-- anki-card: nope -->',
			ctx,
		);
		expect(result.fullyValid).toBe(false);
		expect(result.issues[0]?.message).toBe('Invalid anki-card ID');
	});

	test('reports invalid YAML and never throws', async () => {
		const result = await parseNoteFile('```anki\nFront: [\n```', ctx);
		expect(result.cards).toHaveLength(0);
		expect(result.issues).toHaveLength(1);
		expect(result.fullyValid).toBe(false);
	});
});

describe('frontmatter edge cases', () => {
	test('reports invalid frontmatter YAML and falls back to defaults', async () => {
		const text = ['---', 'anki: [', '---', '```anki', 'Front: x', 'Back: y', '```'].join('\n');
		const result = await parseNoteFile(text, ctx);
		expect(result.cards[0]?.deck).toBe('Default');
		expect(result.issues[0]?.message).toContain('Invalid frontmatter');
		expect(result.fullyValid).toBe(false);
	});

	test('reports invalid frontmatter tags', async () => {
		const text = ['---', 'anki:', '  tags: [bad tag]', '---', '```anki', 'Front: x', 'Back: y', '```'].join('\n');
		const result = await parseNoteFile(text, ctx);
		expect(result.issues[0]?.message).toContain('whitespace');
	});

	test('ignores frontmatter without an anki map', async () => {
		const text = ['---', 'title: Notes', '---', '```anki', 'Front: x', 'Back: y', '```'].join('\n');
		const result = await parseNoteFile(text, ctx);
		expect(result.cards[0]?.deck).toBe('Default');
		expect(result.issues).toEqual([]);
	});

	test('ignores unclosed frontmatter', async () => {
		const result = await parseNoteFile('---\nanki:\n  deck: X\n', ctx);
		expect(result.issues).toEqual([]);
	});
});

describe('block edge cases', () => {
	test('reports an unclosed anki fence', async () => {
		const result = await parseNoteFile('```anki\nFront: x\nBack: y\n', ctx);
		expect(result.cards).toHaveLength(0);
		expect(result.issues[0]?.message).toContain('Unclosed anki code block');
	});

	test('reports a block that is not a mapping', async () => {
		const result = await parseNoteFile('```anki\n- a\n- b\n```', ctx);
		expect(result.cards).toHaveLength(0);
		expect(result.issues[0]?.message).toContain('YAML mapping');
	});

	test('applies a per-block deck override', async () => {
		const result = await parseNoteFile(
			'```anki\ndeck: Languages\nFront: x\nBack: y\n```',
			ctx,
		);
		expect(result.cards[0]?.deck).toBe('Languages');
	});

	test('rejects invalid per-block tags', async () => {
		const result = await parseNoteFile(
			'```anki\ntags: [bad tag]\nFront: x\nBack: y\n```',
			ctx,
		);
		expect(result.cards).toHaveLength(0);
		expect(result.issues[0]?.message).toContain('whitespace');
	});

	test('rejects a non-scalar field value', async () => {
		const result = await parseNoteFile(
			'```anki\nFront: [a, b]\nBack: y\n```',
			ctx,
		);
		expect(result.cards).toHaveLength(0);
		expect(result.issues[0]?.message).toContain('must be a scalar');
	});

	test('uses string and numeric scalars', async () => {
		const result = await parseNoteFile(
			'```anki\nFront: 42\nBack: true\n```',
			ctx,
		);
		expect(result.cards[0]?.fields).toEqual({ Front: '42', Back: 'true' });
	});
});

describe('cloze edge cases', () => {
	const clozeTypes = new Map(noteTypes);
	clozeTypes.set('EmptyCloze', {
		name: 'EmptyCloze',
		kind: 'cloze',
		fields: [],
		clozeField: null,
	});

	test('reports a cloze note type with no usable field', async () => {
		const result = await parseNoteFile(
			'```anki\nmodel: EmptyCloze\n```',
			{ ...ctx, noteTypes: clozeTypes },
		);
		expect(result.cards).toHaveLength(0);
		expect(result.issues[0]?.message).toContain('no cloze field');
	});

	test('reports cloze compile errors', async () => {
		const result = await parseNoteFile(
			"```anki\nmodel: Cloze\nText: '{outer {inner}}'\n```",
			ctx,
		);
		expect(result.cards).toHaveLength(0);
		expect(result.issues[0]?.message).toContain('Nested');
	});

	test('reports a cloze field without markers', async () => {
		const result = await parseNoteFile(
			'```anki\nmodel: Cloze\nText: plain text\n```',
			ctx,
		);
		expect(result.cards).toHaveLength(0);
		expect(result.issues[0]?.message).toContain('no cloze markers');
	});
});
