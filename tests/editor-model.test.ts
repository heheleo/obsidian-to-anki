import { describe, expect, test } from 'bun:test';
import {
	isDirty,
	validateEditorValues,
	type EditorValidationInput,
} from '../src/ui/editor/editor-model';

function clozeInput(
	values: Record<string, string>,
	overrides: Partial<EditorValidationInput> = {},
): EditorValidationInput {
	return {
		kind: 'cloze',
		clozeField: 'Text',
		fieldNames: ['Text', 'Extra'],
		values,
		...overrides,
	};
}

describe('isDirty', () => {
	test('is clean when every value matches', () => {
		expect(isDirty({ Front: 'a' }, { Front: 'a' })).toBe(false);
		expect(
			isDirty(
				{ Front: 'a', Back: 'b' },
				{ Front: 'a', Back: 'b' },
			),
		).toBe(false);
	});

	test('detects a changed value', () => {
		expect(isDirty({ Front: 'a' }, { Front: 'b' })).toBe(true);
		expect(
			isDirty(
				{ Front: 'a', Back: 'b' },
				{ Front: 'a', Back: 'c' },
			),
		).toBe(true);
	});

	test('compares keys that only exist in one record', () => {
		expect(isDirty({}, { Front: '' })).toBe(true);
		expect(isDirty({ Front: '' }, {})).toBe(true);
		expect(isDirty({}, {})).toBe(false);
	});
});

describe('validateEditorValues', () => {
	test('accepts a valid cloze field', () => {
		expect(validateEditorValues(clozeInput({ Text: '{Canberra}' }))).toBeNull();
		expect(
			validateEditorValues(
				clozeInput({ Text: '{Canberra} is the capital' }),
			),
		).toBeNull();
	});

	test('accepts native cloze markers', () => {
		expect(
			validateEditorValues(
				clozeInput({ Text: '{{c1::Canberra}} is the capital' }),
			),
		).toBeNull();
	});

	test('uses clozeField, not the first field', () => {
		expect(
			validateEditorValues({
				kind: 'cloze',
				clozeField: 'Text',
				fieldNames: ['Front', 'Text'],
				values: { Front: 'no markers', Text: '{Canberra}' },
			}),
		).toBeNull();
	});

	test('falls back to the first field when clozeField is null', () => {
		expect(
			validateEditorValues({
				kind: 'cloze',
				clozeField: null,
				fieldNames: ['Text'],
				values: { Text: '{Canberra}' },
			}),
		).toBeNull();
		expect(
			validateEditorValues({
				kind: 'cloze',
				clozeField: null,
				fieldNames: ['Text'],
				values: { Text: 'no markers' },
			}),
		).toBe('Cloze field "Text" has no cloze markers');
	});

	test('reports an unclosed marker', () => {
		expect(
			validateEditorValues(clozeInput({ Text: '{Canberra' })),
		).toBe('Unclosed cloze marker');
	});

	test('reports a nested marker', () => {
		expect(
			validateEditorValues(clozeInput({ Text: '{Outer {Inner}}' })),
		).toBe('Nested cloze shorthand is not supported');
	});

	test('rejects an empty marker', () => {
		expect(validateEditorValues(clozeInput({ Text: '{}' }))).toBe(
			'Empty cloze marker',
		);
	});

	test('rejects an empty field and a field with no markers', () => {
		expect(validateEditorValues(clozeInput({ Text: '' }))).toBe(
			'Cloze field "Text" has no cloze markers',
		);
		expect(validateEditorValues(clozeInput({ Text: 'no markers' }))).toBe(
			'Cloze field "Text" has no cloze markers',
		);
	});

	test('skips validation for normal cards', () => {
		expect(
			validateEditorValues({
				kind: 'normal',
				clozeField: null,
				fieldNames: ['Front', 'Back'],
				values: { Front: '', Back: '' },
			}),
		).toBeNull();
		expect(
			validateEditorValues({
				kind: 'normal',
				clozeField: null,
				fieldNames: ['Front'],
				values: { Front: '{unclosed' },
			}),
		).toBeNull();
	});
});
