import { expect, test } from 'bun:test';
import { protectMath, restoreMath } from '../../src/parser/math';

function render(markdown: string): string {
	const extracted = protectMath(markdown);
	return restoreMath(extracted.text, extracted.math);
}

test('converts inline dollar math to Anki delimiters', () => {
	const extracted = protectMath('Area: $x^2$');
	expect(extracted.text).not.toContain('$x^2$');
	expect(restoreMath(extracted.text, extracted.math)).toBe('Area: \\(x^2\\)');
});

test('converts display dollar math to Anki delimiters', () => {
	expect(render('$$\\frac{1}{2}$$')).toBe('\\[\\frac{1}{2}\\]');
});

test('leaves escaped dollars and code unchanged', () => {
	expect(render('Price: \\$5 and `$x$`')).toBe('Price: \\$5 and `$x$`');
	expect(render('```\n$x$\n```')).toBe('```\n$x$\n```');
});

test('protects existing Anki delimiters', () => {
	expect(render('Already \\(x\\) and \\[y\\]')).toBe('Already \\(x\\) and \\[y\\]');
});

test('escapes HTML characters inside math', () => {
	expect(render('$a < b & c$')).toBe('\\(a &lt; b &amp; c\\)');
});

test('leaves unclosed math literal', () => {
	expect(render('A $x and no close')).toBe('A $x and no close');
});

test('handles escaped characters inside inline math', () => {
	expect(render('$a \\$ b$')).toBe('\\(a \\$ b\\)');
});
