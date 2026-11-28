import { expect, test } from 'bun:test';
import { clozePreview, parseClozeDisplay } from '../src/ui/cloze-display';

test('splits compiled cloze text into text and cloze segments', () => {
	expect(parseClozeDisplay('The capital is {{c1::Canberra::city}}.')).toEqual([
		{ type: 'text', text: 'The capital is ' },
		{ type: 'cloze', answer: 'Canberra', hint: 'city', group: 1 },
		{ type: 'text', text: '.' },
	]);
});

test('handles several clozes and plain text', () => {
	expect(parseClozeDisplay('{{c1::A}} and {{c2::B}}')).toEqual([
		{ type: 'cloze', answer: 'A', hint: null, group: 1 },
		{ type: 'text', text: ' and ' },
		{ type: 'cloze', answer: 'B', hint: null, group: 2 },
	]);
});


test('builds a Markdown preview with hidden or revealed clozes', () => {
	const segments = parseClozeDisplay('Capital: {{c1::Canberra::city}} ($x^2$)');
	expect(clozePreview(segments, false)).toBe('Capital: [city] ($x^2$)');
	expect(clozePreview(segments, true)).toBe('Capital: Canberra ($x^2$)');
});
