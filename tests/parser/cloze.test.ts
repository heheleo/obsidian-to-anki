import { describe, expect, test } from 'bun:test';
import { compileCloze } from '../../src/parser/cloze';

describe('compileCloze', () => {
	test('auto-numbers shorthand in order', () => {
		expect(compileCloze('The capital is {Canberra}.')).toEqual({
			text: 'The capital is {{c1::Canberra}}.',
			groups: [1],
			issues: [],
		});
		expect(compileCloze('{Canberra} was founded in {1913}.')).toEqual({
			text: '{{c1::Canberra}} was founded in {{c2::1913}}.',
			groups: [1, 2],
			issues: [],
		});
	});

	test('supports hints and explicit groups', () => {
		expect(compileCloze('{Canberra|city}')).toEqual({
			text: '{{c1::Canberra::city}}',
			groups: [1],
			issues: [],
		});
		expect(compileCloze('{2:Paris}')).toEqual({
			text: '{{c2::Paris}}',
			groups: [2],
			issues: [],
		});
	});

	test('reserves explicit groups before auto-numbering', () => {
		expect(compileCloze('{2:Paris} {Canberra} {1913}')).toEqual({
			text: '{{c2::Paris}} {{c1::Canberra}} {{c3::1913}}',
			groups: [2, 1, 3],
			issues: [],
		});
	});

	test('compiles repeated explicit groups to the same card', () => {
		expect(compileCloze('{1:capital} and {1:Canberra}')).toEqual({
			text: '{{c1::capital}} and {{c1::Canberra}}',
			groups: [1, 1],
			issues: [],
		});
	});

	test('passes native Anki clozes through', () => {
		expect(compileCloze('{{c1::Canberra::city}}')).toEqual({
			text: '{{c1::Canberra::city}}',
			groups: [1],
			issues: [],
		});
	});

	test('protects math and code regions', () => {
		const source = 'Math $x^{2}$ and `{code}` and {Canberra}.';
		expect(compileCloze(source)).toEqual({
			text: 'Math $x^{2}$ and `{code}` and {{c1::Canberra}}.',
			groups: [1],
			issues: [],
		});
	});

	test('honors escaped braces and pipes', () => {
		expect(compileCloze('\\{literal\\} {Canberra\\|city}')).toEqual({
			text: '{literal} {{c1::Canberra|city}}',
			groups: [1],
			issues: [],
		});
	});

	test('rejects nested and unbalanced shorthand', () => {
		expect(compileCloze('{outer {inner}}').issues.length).toBe(1);
		expect(compileCloze('{unclosed').issues.length).toBe(1);
	});
});

test('does not swallow text after an unmatched dollar', () => {
	expect(compileCloze('It costs $5 for {Canberra}.')).toEqual({
		text: 'It costs $5 for {{c1::Canberra}}.',
		groups: [1],
		issues: [],
	});
});

test('does not swallow text after an unmatched backtick', () => {
	expect(compileCloze('`unclosed {Canberra}')).toEqual({
		text: '`unclosed {{c1::Canberra}}',
		groups: [1],
		issues: [],
	});
});
