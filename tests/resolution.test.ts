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
	expect(result.card?.fields.Front).toBe('A');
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
	expect(result.cardId).toBeNull();
});

test('resolves a card by its embedded UUID', async () => {
	const id = '550e8400-e29b-41d4-a716-446655440000';
	const state = createEmptyState();
	state.cards = { [id]: entry(id, 'note-a', 'h-a') };
	state.files['A.md'] = {
		path: 'A.md',
		mtime: 1,
		size: 1,
		order: [id],
		hashes: ['h-a'],
	};
	const result = resolveCard({
		file: 'A.md',
		lineStart: 1,
		cards: [card('A', 'h-a', { sourceId: id })],
		state,
		generateId: () => 'x',
	});
	expect(result.cardId).toBe(id);
});

test('resolves a newly generated card by line', () => {
	const result = resolveCard({
		file: 'A.md',
		lineStart: 6,
		cards: [card('A', 'h-a', { lineStart: 6 })],
		state: createEmptyState(),
		generateId: () => 'generated',
	});
	expect(result.cardId).toBe('generated');
	expect(result.card?.fields.Front).toBe('A');
});
