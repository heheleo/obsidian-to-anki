import { expect, test } from 'bun:test';
import { findMovedCardId, matchFile, matchVault } from '../src/sync/matcher';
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

test('a partial file performs no writes and keeps its previous index', () => {
	const state = createEmptyState();
	state.cards = {
		a: entry('a', 'note-a', 'h-a'),
		b: entry('b', 'note-b', 'h-b'),
	};
	const previous = {
		path: 'A.md',
		mtime: 1,
		size: 1,
		order: ['a', 'b'],
		hashes: ['h-a', 'h-b'],
	};
	state.files['A.md'] = previous;

	const result = matchFile({
		file: 'A.md',
		cards: [
			card('A', 'h-a', { lineStart: 1 }),
			card('C', 'h-c', { lineStart: 6 }),
		],
		previous,
		cardsById: state.cards,
		fullyValid: false,
		generateId: () => 'new-id',
	});
	expect(result.assignments).toEqual([]);
	expect(result.newCards).toEqual([]);
	expect(result.orphanedIds).toEqual([]);
	expect(result.nextFile).toEqual(previous);
});

test('a cross-file transfer is not also reported as orphaned', () => {
	const state = createEmptyState();
	state.cards = { a: entry('a', 'note-a', 'h-a') };
	state.files['A.md'] = {
		path: 'A.md',
		mtime: 1,
		size: 1,
		order: ['a'],
		hashes: ['h-a'],
	};
	const result = matchVault({
		files: [
			{ file: 'A.md', cards: [], fullyValid: true },
			{
				file: 'B.md',
				cards: [card('A', 'h-a', { file: 'B.md', lineStart: 1 })],
				fullyValid: true,
			},
		],
		state,
		currentPaths: ['A.md', 'B.md'],
		generateId: () => 'x',
	});
	expect(result.transfers).toEqual([
		{ cardId: 'a', fromFile: 'A.md', toFile: 'B.md' },
	]);
	expect(result.orphanedIds).toEqual([]);
});

test('uses the embedded UUID instead of hashes', () => {
	const id = '550e8400-e29b-41d4-a716-446655440000';
	const state = createEmptyState();
	state.cards = { [id]: entry(id, 'note-a', 'old-hash') };
	state.files['A.md'] = {
		path: 'A.md',
		mtime: 1,
		size: 1,
		order: [id],
		hashes: ['old-hash'],
	};
	const result = matchFile({
		file: 'A.md',
		cards: [card('A', 'new-hash', { sourceId: id, lineStart: 1 })],
		previous: state.files['A.md'],
		cardsById: state.cards,
		fullyValid: true,
		generateId: () => 'generated',
	});
	expect(result.assignments[0]?.cardId).toBe(id);
	expect(result.newCards).toEqual([]);
	expect(result.orphanedIds).toEqual([]);
});

test('does not pair a Basic entry with a Cloze card', () => {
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
		cards: [card('cloze', 'h-cloze', { kind: 'cloze', model: 'Cloze' })],
		previous: state.files['A.md'],
		cardsById: state.cards,
		fullyValid: true,
		generateId: () => 'new-id',
	});
	expect(result.assignments).toEqual([]);
	expect(result.newCards[0]?.cardId).toBe('new-id');
	expect(result.orphanedIds).toEqual(['a']);
});

test('rejects duplicate embedded IDs in one file', () => {
	const id = '550e8400-e29b-41d4-a716-446655440000';
	const state = createEmptyState();
	const result = matchFile({
		file: 'A.md',
		cards: [
			card('A', 'h-a', { sourceId: id, lineStart: 1 }),
			card('B', 'h-b', { sourceId: id, lineStart: 6 }),
		],
		cardsById: state.cards,
		fullyValid: true,
		generateId: () => 'generated',
	});
	expect(result.assignments).toEqual([]);
	expect(result.newCards).toEqual([]);
	expect(result.ambiguous).toHaveLength(2);
});

test('rejects duplicate embedded IDs across live files', () => {
	const id = '550e8400-e29b-41d4-a716-446655440000';
	const state = createEmptyState();
	const result = matchVault({
		files: [
			{
				file: 'A.md',
				cards: [card('A', 'h-a', { file: 'A.md', sourceId: id })],
				fullyValid: true,
			},
			{
				file: 'B.md',
				cards: [card('B', 'h-b', { file: 'B.md', sourceId: id })],
				fullyValid: true,
			},
		],
		state,
		currentPaths: ['A.md', 'B.md'],
		generateId: () => 'generated',
	});
	expect(result.files['A.md']?.assignments).toEqual([]);
	expect(result.files['B.md']?.newCards).toEqual([]);
	expect(result.ambiguous).toHaveLength(2);
});

test('an explicit ID moved to a new file is not orphaned', () => {
	const id = '550e8400-e29b-41d4-a716-446655440000';
	const state = createEmptyState();
	state.cards = { [id]: entry(id, 'note-a', 'h-a', { file: 'Old.md' }) };
	state.files['Old.md'] = {
		path: 'Old.md',
		mtime: 1,
		size: 1,
		order: [id],
		hashes: ['h-a'],
	};
	const result = matchVault({
		files: [
			{
				file: 'New.md',
				cards: [card('A', 'h-a', { file: 'New.md', sourceId: id })],
				fullyValid: true,
			},
		],
		state,
		currentPaths: ['New.md'],
		generateId: () => 'generated',
	});
	expect(result.files['New.md']?.assignments[0]?.cardId).toBe(id);
	expect(result.orphanedIds).toEqual([]);
});

test('rejects a copied explicit ID when the source file is unchanged', () => {
	const id = '550e8400-e29b-41d4-a716-446655440000';
	const state = createEmptyState();
	state.cards = { [id]: entry(id, 'note-a', 'h-a', { file: 'A.md' }) };
	state.files['A.md'] = {
		path: 'A.md',
		mtime: 1,
		size: 1,
		order: [id],
		hashes: ['h-a'],
	};
	const result = matchVault({
		files: [
			{
				file: 'B.md',
				cards: [card('B', 'h-b', { file: 'B.md', sourceId: id })],
				fullyValid: true,
			},
		],
		state,
		currentPaths: ['A.md', 'B.md'],
		generateId: () => 'generated',
	});
	expect(result.files['B.md']?.assignments).toEqual([]);
	expect(result.ambiguous.length).toBeGreaterThan(0);
});

test('rejects a legacy assignment that collides with an explicit ID', () => {
	const id = '550e8400-e29b-41d4-a716-446655440000';
	const state = createEmptyState();
	state.cards = { [id]: entry(id, 'note-a', 'h-a', { file: 'A.md' }) };
	state.files['A.md'] = {
		path: 'A.md',
		mtime: 1,
		size: 1,
		order: [id],
		hashes: ['h-a'],
	};
	const result = matchVault({
		files: [
			{
				file: 'A.md',
				cards: [card('A', 'h-a', { file: 'A.md' })],
				fullyValid: true,
			},
			{
				file: 'B.md',
				cards: [card('B', 'h-b', { file: 'B.md', sourceId: id })],
				fullyValid: true,
			},
		],
		state,
		currentPaths: ['A.md', 'B.md'],
		generateId: () => 'generated',
	});
	expect(result.files['A.md']?.assignments).toEqual([]);
	expect(result.files['B.md']?.assignments).toEqual([]);
	expect(result.ambiguous.length).toBeGreaterThan(0);
});


test('reuses a moved card ID when the old file is missing', () => {
	const id = '550e8400-e29b-41d4-a716-446655440000';
	const state = createEmptyState();
	state.cards = { [id]: entry(id, 'note-a', 'h-a', { file: 'Old.md' }) };
	state.files['Old.md'] = {
		path: 'Old.md',
		mtime: 1,
		size: 1,
		order: [id],
		hashes: ['h-a'],
	};
	expect(
		findMovedCardId(
			card('A', 'h-a', { file: 'New.md' }),
			state,
			new Set(['New.md']),
		),
	).toBe(id);
});

test('does not reuse an ID when the moved card content changed', () => {
	const id = '550e8400-e29b-41d4-a716-446655440000';
	const state = createEmptyState();
	state.cards = { [id]: entry(id, 'note-a', 'h-a', { file: 'Old.md' }) };
	state.files['Old.md'] = {
		path: 'Old.md',
		mtime: 1,
		size: 1,
		order: [id],
		hashes: ['h-a'],
	};
	expect(
		findMovedCardId(
			card('A', 'h-changed', { file: 'New.md' }),
			state,
			new Set(['New.md']),
		),
	).toBeNull();
});

test('ignores order entries whose state record is missing', () => {
	const state = createEmptyState();
	state.cards = { a: entry('a', 'note-a', 'h-a') };
	state.files['A.md'] = {
		path: 'A.md',
		mtime: 1,
		size: 1,
		order: ['ghost', 'a'],
		hashes: ['h-ghost', 'h-a'],
	};
	const result = matchFile({
		file: 'A.md',
		cards: [card('A', 'h-a')],
		previous: state.files['A.md'],
		cardsById: state.cards,
		fullyValid: true,
		generateId: () => 'generated',
	});
	expect(result.assignments.map((assignment) => assignment.cardId)).toEqual([
		'a',
	]);
});

test('pairs equal counts by position when the hashes all changed', () => {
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
		cards: [card('rewritten', 'h-new')],
		previous: state.files['A.md'],
		cardsById: state.cards,
		fullyValid: true,
		generateId: () => 'generated',
	});
	expect(result.assignments[0]?.cardId).toBe('a');
	expect(result.orphanedIds).toEqual([]);
});

test('pairs unequal counts by preview similarity', () => {
	const state = createEmptyState();
	state.cards = {
		a: entry('a', 'note-a', 'h-a', { preview: 'capital of australia' }),
		b: entry('b', 'note-b', 'h-b', {
			model: 'Cloze',
			preview: 'weather forecast',
		}),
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
		cards: [card('C', 'h-c', { preview: 'capital of australia' })],
		previous: state.files['A.md'],
		cardsById: state.cards,
		fullyValid: true,
		generateId: () => 'generated',
	});
	expect(result.assignments[0]?.cardId).toBe('a');
	expect(result.orphanedIds).toEqual(['b']);
});

test('reports cards that cannot be matched confidently', () => {
	const state = createEmptyState();
	state.cards = {
		a: entry('a', 'note-a', 'h-a', { preview: 'aaaa' }),
		b: entry('b', 'note-b', 'h-b', { preview: 'bbbb' }),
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
		cards: [card('C', 'h-c', { preview: 'zzzz' })],
		previous: state.files['A.md'],
		cardsById: state.cards,
		fullyValid: true,
		generateId: () => 'generated',
	});
	expect(result.assignments).toEqual([]);
	expect(result.ambiguous[0]?.reason).toContain('confidently');
	expect(result.orphanedIds).toEqual(['a', 'b']);
});

test('an invalid file without previous state gets an empty index', () => {
	const result = matchFile({
		file: 'New.md',
		cards: [],
		cardsById: {},
		fullyValid: false,
		generateId: () => 'x',
	});
	expect(result.nextFile).toEqual({
		path: 'New.md',
		mtime: 0,
		size: 0,
		order: [],
		hashes: [],
	});
});

test('refuses to guess when multiple moved cards match', () => {
	const state = createEmptyState();
	state.cards = {
		a: entry('a', 'note-a', 'h-a', { file: 'A.md' }),
		b: entry('b', 'note-b', 'h-a', { file: 'B.md' }),
	};
	state.files['A.md'] = {
		path: 'A.md',
		mtime: 1,
		size: 1,
		order: ['a'],
		hashes: ['h-a'],
	};
	state.files['B.md'] = {
		path: 'B.md',
		mtime: 1,
		size: 1,
		order: ['b'],
		hashes: ['h-a'],
	};
	expect(() =>
		findMovedCardId(card('A', 'h-a'), state, new Set()),
	).toThrow('Multiple moved cards');
});

test('reuses a missing card ID when its hash appears in a new file', () => {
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
		currentPaths: ['New.md'],
		generateId: () => 'generated',
	});
	expect(result.transfers).toEqual([
		{ cardId: 'a', fromFile: 'Old.md', toFile: 'New.md' },
	]);
	expect(result.files['New.md']?.assignments[0]?.cardId).toBe('a');
	expect(result.orphanedIds).toEqual([]);
});

test('deduplicates orphan candidates from missing and parsed files', () => {
	const state = createEmptyState();
	state.cards = { a: entry('a', 'note-a', 'h-a', { file: 'Gone.md' }) };
	state.files['Gone.md'] = {
		path: 'Gone.md',
		mtime: 1,
		size: 1,
		order: ['a'],
		hashes: ['h-a'],
	};
	const result = matchVault({
		files: [{ file: 'Gone.md', cards: [], fullyValid: true }],
		state,
		currentPaths: [],
		generateId: () => 'generated',
	});
	expect(result.files['Gone.md']?.orphanedIds).toEqual(['a']);
	expect(result.orphanedIds).toEqual(['a']);
});
