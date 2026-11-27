import { expect, test } from 'bun:test';
import { createEmptyState, normalizeState } from '../src/sync/state';

test('creates versioned empty state', () => {
	expect(createEmptyState()).toMatchObject({ version: 1, files: {}, cards: {} });
});

test('normalizes corrupt state instead of throwing', () => {
	expect(normalizeState(null)).toEqual(createEmptyState());
	expect(normalizeState({ version: 1, files: 'bad', cards: [] })).toEqual(
		createEmptyState(),
	);
});
