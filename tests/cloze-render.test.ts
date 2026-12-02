import { expect, test } from 'bun:test';
import { buildClozeMarkdown } from '../src/ui/cloze-render';
import { parseClozeDisplay } from '../src/ui/cloze-display';

test('builds one token per deletion and preserves surrounding Markdown', () => {
	const segments = parseClozeDisplay(
		'**{{c1::Canberra::city}}** is {{c2::Sydney}}.',
	);
	const hidden = buildClozeMarkdown(segments, false);
	expect(hidden.markdown).toBe('**\uE0000\uE001** is \uE0001\uE001.');
	expect(hidden.tokens.get('\uE0000\uE001')).toEqual({
		answer: 'Canberra',
		hint: 'city',
		group: 1,
	});
	expect(hidden.tokens.get('\uE0001\uE001')).toEqual({
		answer: 'Sydney',
		hint: null,
		group: 2,
	});
});

test('revealed Markdown keeps the same tokens and no answer text leaks', () => {
	const segments = parseClozeDisplay('{{c1::Secret}} and {{c2::Other}}');
	const hidden = buildClozeMarkdown(segments, false);
	const revealed = buildClozeMarkdown(segments, true);
	expect(revealed.markdown).toBe(hidden.markdown);
	expect(revealed.markdown).not.toContain('Secret');
	expect([...hidden.tokens.keys()]).toEqual([...revealed.tokens.keys()]);
});

test('plain text passes through unchanged', () => {
	const result = buildClozeMarkdown(
		[{ type: 'text', text: 'no deletions here' }],
		true,
	);
	expect(result.markdown).toBe('no deletions here');
	expect(result.tokens.size).toBe(0);
});
