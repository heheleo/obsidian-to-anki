import { expect, test } from 'bun:test';
import { parse as parseYaml } from 'yaml';
import { parseNoteFile } from '../../src/parser/parse-note';
import type { NoteTypeInfo } from '../../src/parser/validate';

const noteTypes = new Map<string, NoteTypeInfo>([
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
	sourcePath: 'A.md',
	defaults: { deck: 'Default', model: 'Cloze', tags: [] },
	noteTypes,
	parseYaml,
};

test('keeps raw cloze shorthand for editing', async () => {
	const text = '```anki\nText: "Capital: {Canberra}"\n```';
	const result = await parseNoteFile(text, ctx);
	expect(result.cards[0]?.sourceFields.Text).toBe('Capital: {Canberra}');
	expect(result.cards[0]?.fields.Text).toBe('Capital: {{c1::Canberra}}');
	expect(result.cards[0]?.sourceBody).toBe('Text: "Capital: {Canberra}"');
});
