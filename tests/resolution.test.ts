import { expect, test } from 'bun:test';
import { resolveCard } from '../src/sync/resolution';
import { createEmptyState } from '../src/sync/state';
import { card, entry } from './helpers';

const id = '550e8400-e29b-41d4-a716-446655440000';

test('resolves a card by its embedded UUID', () => {
	const state = createEmptyState();
	state.cards = { [id]: entry(id, 'note-a', 'h-a') };
	const result = resolveCard({
		file: 'A.md',
		lineStart: 6,
		cards: [card('A', 'h-a', { sourceId: id, lineStart: 6 })],
		state,
	});
	expect(result.cardId).toBe(id);
	expect(result.card?.fields.Front).toBe('A');
});

test('reports a UUID with no state entry as new', () => {
	const result = resolveCard({
		file: 'A.md',
		lineStart: 1,
		cards: [card('A', 'h-a', { sourceId: id })],
		state: createEmptyState(),
	});
	expect(result.card).not.toBeNull();
	expect(result.cardId).toBeNull();
});

test('reports a card without a UUID as new', () => {
	const result = resolveCard({
		file: 'A.md',
		lineStart: 1,
		cards: [card('A', 'h-a')],
		state: createEmptyState(),
	});
	expect(result.card).not.toBeNull();
	expect(result.cardId).toBeNull();
});

test('returns none for an unmatched block', () => {
	const result = resolveCard({
		file: 'A.md',
		lineStart: 99,
		cards: [card('A', 'h-a', { lineStart: 6 })],
		state: createEmptyState(),
	});
	expect(result.card).toBeNull();
	expect(result.cardId).toBeNull();
});
