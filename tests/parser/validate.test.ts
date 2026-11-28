import { describe, expect, test } from 'bun:test';
import {
	normalizeTags,
	resolveClozeField,
	scalarToString,
} from '../../src/parser/validate';

describe('normalizeTags', () => {
	test('accepts a list or a comma-separated string', () => {
		expect(normalizeTags(undefined)).toEqual([]);
		expect(normalizeTags(null)).toEqual([]);
		expect(normalizeTags([' #jp ', 'verbs', 'jp', ''])).toEqual([
			'jp',
			'verbs',
		]);
		expect(normalizeTags('jp, #verbs')).toEqual(['jp', 'verbs']);
	});

	test('rejects values that are not tags', () => {
		expect(() => normalizeTags(42)).toThrow('list or a comma-separated string');
		expect(() => normalizeTags([1])).toThrow('tag must be a string');
		expect(() => normalizeTags(['two words'])).toThrow('contains whitespace');
	});
});

describe('scalarToString', () => {
	test('stringifies scalars and preserves null as empty', () => {
		expect(scalarToString('x')).toBe('x');
		expect(scalarToString(3)).toBe('3');
		expect(scalarToString(false)).toBe('false');
		expect(scalarToString(null)).toBe('');
		expect(scalarToString(['x'])).toBeNull();
		expect(scalarToString({ x: 1 })).toBeNull();
	});
});

describe('resolveClozeField', () => {
	test('prefers a configured field and falls back to the first field', () => {
		expect(
			resolveClozeField({
				name: 'Cloze',
				kind: 'cloze',
				fields: ['Text', 'Extra'],
				clozeField: 'Text',
			}),
		).toBe('Text');
		expect(
			resolveClozeField({
				name: 'Cloze',
				kind: 'cloze',
				fields: ['Text', 'Extra'],
				clozeField: 'Missing',
			}),
		).toBe('Text');
		expect(
			resolveClozeField({
				name: 'Cloze',
				kind: 'cloze',
				fields: [],
				clozeField: null,
			}),
		).toBe('');
	});
});
