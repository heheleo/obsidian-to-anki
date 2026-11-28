import { expect, test } from 'bun:test';
import { insertCardIdComments, planMissingCardIds } from '../src/sync/uuid-insert';
import { card } from './helpers';

const a = '550e8400-e29b-41d4-a716-446655440000';
const b = '550e8400-e29b-41d4-a716-446655440001';
const c = '550e8400-e29b-41d4-a716-446655440002';

test('inserts after closing fences without shifting earlier insertions', () => {
	const text = [
		'```anki',
		'Front: a',
		'Back: b',
		'```',
		'',
		'```anki',
		'Front: c',
		'Back: d',
		'```',
		'',
	].join('\n');
	const result = insertCardIdComments(text, [
		{ afterLine: 4, id: a },
		{ afterLine: 9, id: b },
	]);
	expect(result).toContain(`<!-- anki-card: ${a} -->`);
	expect(result).toContain(`<!-- anki-card: ${b} -->`);
	expect(result.indexOf(a)).toBeLessThan(result.indexOf(b));
});

test('does not duplicate an existing comment', () => {
	const text = `\`\`\`\n<!-- anki-card: ${a} -->\n`;
	expect(insertCardIdComments(text, [{ afterLine: 1, id: a }])).toBe(text);
});

test('reuses the closing fence indentation when appending after the final line', () => {
	const text = ['  ```anki', '  Front: x', '  Back: y', '  ```'].join('\n');
	const result = insertCardIdComments(text, [{ afterLine: 4, id: a }]);
	expect(result).toBe(
		['  ```anki', '  Front: x', '  Back: y', '  ```', `  <!-- anki-card: ${a} -->`].join('\n'),
	);
});


test('does not duplicate a comment separated by blank lines', () => {
	const text = `\`\`\`\n\n<!-- anki-card: ${a} -->\n`;
	expect(insertCardIdComments(text, [{ afterLine: 1, id: a }])).toBe(text);
});


test('refuses to insert after a line that is not a closing fence', () => {
	expect(() =>
		insertCardIdComments('not a fence\n', [{ afterLine: 1, id: a }]),
	).toThrow('not a closing fence');
});

test('rejects an insertion line that is not a positive integer', () => {
	expect(() =>
		insertCardIdComments('```\n', [{ afterLine: 0, id: a }]),
	).toThrow('Invalid insertion line');
	expect(() =>
		insertCardIdComments('```\n', [{ afterLine: 1.5, id: a }]),
	).toThrow('Invalid insertion line');
});

test('rejects an insertion line past the end of the file', () => {
	expect(() =>
		insertCardIdComments('```\n', [{ afterLine: 9, id: a }]),
	).toThrow('past the file');
});

test('plans an insertion for every card without an embedded ID', () => {
	const first = card('A', 'h-a', { lineEnd: 4 });
	const second = card('B', 'h-b', { lineEnd: 9 });
	const embedded = card('C', 'h-c', { sourceId: b, lineEnd: 14 });
	const overridden = card('D', 'h-d', { lineEnd: 19 });

	const insertions = planMissingCardIds(
		[first, second, embedded, overridden],
		[
			{ card: first, cardId: a },
			{ card: second, cardId: b },
			{ card: overridden, cardId: b },
		],
		[],
		new Map([[overridden, c]]),
	);

	expect(insertions).toEqual([
		{ afterLine: 4, id: a },
		{ afterLine: 9, id: b },
		{ afterLine: 19, id: c },
	]);
});

test('skips cards with neither an assignment nor an override', () => {
	const only = card('A');
	expect(planMissingCardIds([only], [], [])).toEqual([]);
	expect(
		planMissingCardIds([only], [{ card: only, cardId: '  ' }], []),
	).toEqual([]);
});

test('rejects an invalid generated ID', () => {
	const only = card('A');
	expect(() =>
		planMissingCardIds([only], [{ card: only, cardId: 'nope' }], []),
	).toThrow('Invalid anki-card ID');
});

test('rejects duplicate IDs', () => {
	const first = card('A');
	const second = card('B');
	expect(() =>
		planMissingCardIds(
			[first, second],
			[
				{ card: first, cardId: a },
				{ card: second, cardId: a },
			],
			[],
		),
	).toThrow('Duplicate anki-card ID');
});
