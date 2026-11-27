import { expect, test } from 'bun:test';
import { resolveCard } from '../src/sync/resolution';
import { createEmptyState } from '../src/sync/state';
import { card, entry } from './helpers';

test('resolves a block by line after an insertion', () => {
	const state = createEmptyState();
	state.cards = { a: entry('a', 'note-a', 'h-a') };
	state.files['A.md'] = {
		path: 'A.md',
		mtime: 1,
		size: 1,
		order: ['a'],
		hashes: ['h-a'],
	};
	const result = resolveCard({
		file: 'A.md',
		lineStart: 6,
		cards: [
			card('new', 'h-new', { lineStart: 1 }),
			card('A', 'h-a', { lineStart: 6 }),
		],
		state,
		generateId: () => 'x',
	});
	expect(result.cardId).toBe('a');
	expect(result.confidence).toBe('exact');
});

test('returns none for an unmatched block', () => {
	const state = createEmptyState();
	const result = resolveCard({
		file: 'A.md',
		lineStart: 99,
		cards: [card('A', 'h-a', { lineStart: 6 })],
		state,
		generateId: () => 'x',
	});
	expect(result.confidence).toBe('none');
});
