import { expect, test } from 'bun:test';
import { matchFile, matchVault } from '../src/sync/matcher';
import { createEmptyState } from '../src/sync/state';
import { card, entry } from './helpers';

test('an inserted card keeps the existing cards on their notes', () => {
	const state = createEmptyState();
	state.cards = {
		a: entry('a', 'note-a', 'h-a'),
		b: entry('b', 'note-b', 'h-b'),
	};
	state.files['A.md'] = {
		path: 'A.md',
		mtime: 1,
		size: 1,
		order: ['a', 'b'],
		hashes: ['h-a', 'h-b'],
	};

	const result = matchFile({
		file: 'A.md',
		cards: [
			card('new', 'h-new', { lineStart: 1 }),
			card('A', 'h-a', { lineStart: 6 }),
			card('B', 'h-b', { lineStart: 11 }),
		],
		previous: state.files['A.md'],
		cardsById: state.cards,
		fullyValid: true,
		generateId: () => 'new-id',
	});
	expect(
		result.assignments.map((a) => [a.card.fields.Front, a.cardId]),
	).toEqual([
		['A', 'a'],
		['B', 'b'],
	]);
	expect(result.newCards[0]?.cardId).toBe('new-id');
	expect(result.newCards[0]?.card.fields.Front).toBe('new');
});

test('a validation error in the file suppresses orphan marking', () => {
	const state = createEmptyState();
	state.cards = { a: entry('a', 'note-a', 'h-a') };
	state.files['A.md'] = {
		path: 'A.md',
		mtime: 1,
		size: 1,
		order: ['a'],
		hashes: ['h-a'],
	};
	const result = matchFile({
		file: 'A.md',
		cards: [],
		previous: state.files['A.md'],
		cardsById: state.cards,
		fullyValid: false,
		generateId: () => 'x',
	});
	expect(result.orphanedIds).toEqual([]);
});

test('missing files are reconciled before orphaning', () => {
	const state = createEmptyState();
	state.cards = { a: entry('a', 'note-a', 'h-a', { file: 'Old.md' }) };
	state.files['Old.md'] = {
		path: 'Old.md',
		mtime: 1,
		size: 1,
		order: ['a'],
		hashes: ['h-a'],
	};
	const result = matchVault({
		files: [
			{
				file: 'New.md',
				cards: [card('A', 'h-a', { file: 'New.md', lineStart: 1 })],
				fullyValid: true,
			},
		],
		state,
		generateId: () => 'x',
	});
	expect(result.transfers).toEqual([
		{ cardId: 'a', fromFile: 'Old.md', toFile: 'New.md' },
	]);
	expect(result.orphanedIds).toEqual([]);
});
