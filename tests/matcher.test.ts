import { expect, test } from 'bun:test';
import { matchFile, matchVault } from '../src/sync/matcher';
import { createEmptyState } from '../src/sync/state';
import type { FileEntry } from '../src/types';
import { card, entry } from './helpers';

const id = '550e8400-e29b-41d4-a716-446655440000';
const other = '550e8400-e29b-41d4-a716-446655440001';

const file = (path: string): FileEntry => ({ path, mtime: 1, size: 1 });

test('assigns an existing UUID and creates an unknown UUID', () => {
	const state = createEmptyState();
	state.cards = { [id]: entry(id, 'note-a', 'h-a') };
	const result = matchFile({
		file: 'A.md',
		cards: [
			card('A', 'h-a', { sourceId: id }),
			card('B', 'h-b', { sourceId: other, lineStart: 6 }),
		],
		previous: file('A.md'),
		cardsById: state.cards,
		fullyValid: true,
	});
	expect(result.assignments).toEqual([
		expect.objectContaining({ cardId: id }),
	]);
	expect(result.newCards).toEqual([
		expect.objectContaining({ cardId: other }),
	]);
	expect(result.orphanedIds).toEqual([]);
	expect(result.nextFile).toEqual({ path: 'A.md', mtime: 1, size: 1 });
});

test('rejects a card without a UUID', () => {
	const result = matchFile({
		file: 'A.md',
		cards: [card('A', 'h-a')],
		cardsById: {},
		fullyValid: true,
	});
	expect(result.assignments).toEqual([]);
	expect(result.newCards).toEqual([]);
	expect(result.ambiguous[0]?.reason).toContain('missing');
});

test('rejects duplicate UUIDs in one file', () => {
	const result = matchFile({
		file: 'A.md',
		cards: [
			card('A', 'h-a', { sourceId: id }),
			card('B', 'h-b', { sourceId: id, lineStart: 6 }),
		],
		cardsById: {},
		fullyValid: true,
	});
	expect(result.assignments).toEqual([]);
	expect(result.newCards).toEqual([]);
	expect(result.ambiguous).toHaveLength(2);
});

test('rejects a UUID that is also owned by an unparsed live file', () => {
	const state = createEmptyState();
	state.cards = { [id]: entry(id, 'note-a', 'h-a', { file: 'A.md' }) };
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
	});
	expect(result.files['B.md']?.assignments).toEqual([]);
	expect(result.ambiguous.length).toBeGreaterThan(0);
});

test('rejects duplicate UUIDs across parsed files', () => {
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
		state: createEmptyState(),
		currentPaths: ['A.md', 'B.md'],
	});
	expect(result.files['A.md']?.assignments).toEqual([]);
	expect(result.files['B.md']?.assignments).toEqual([]);
	expect(result.ambiguous).toHaveLength(2);
});

test('an explicit UUID moved to a new file keeps its note', () => {
	const state = createEmptyState();
	state.cards = { [id]: entry(id, 'note-a', 'h-a', { file: 'Old.md' }) };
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
	});
	expect(result.files['New.md']?.assignments[0]?.cardId).toBe(id);
	expect(result.orphanedIds).toEqual([]);
});

test('a removed block orphans its card', () => {
	const state = createEmptyState();
	state.cards = { [id]: entry(id, 'note-a', 'h-a', { file: 'A.md' }) };
	const result = matchVault({
		files: [{ file: 'A.md', cards: [], fullyValid: true }],
		state,
		currentPaths: ['A.md'],
	});
	expect(result.orphanedIds).toEqual([id]);
});

test('a deleted file orphans its cards', () => {
	const state = createEmptyState();
	state.cards = { [id]: entry(id, 'note-a', 'h-a', { file: 'Old.md' }) };
	const result = matchVault({
		files: [],
		state,
		currentPaths: [],
	});
	expect(result.orphanedIds).toEqual([id]);
});

test('a partial file performs no writes', () => {
	const state = createEmptyState();
	state.cards = { [id]: entry(id, 'note-a', 'h-a', { file: 'A.md' }) };
	const result = matchFile({
		file: 'A.md',
		cards: [card('A', 'h-a', { sourceId: id })],
		previous: file('A.md'),
		cardsById: state.cards,
		fullyValid: false,
	});
	expect(result.assignments).toEqual([]);
	expect(result.newCards).toEqual([]);
	expect(result.orphanedIds).toEqual([]);
	expect(result.nextFile).toEqual(file('A.md'));
});

test('a partial file without a previous index gets an empty index', () => {
	const result = matchFile({
		file: 'A.md',
		cards: [],
		cardsById: {},
		fullyValid: false,
	});
	expect(result.nextFile).toEqual({ path: 'A.md', mtime: 0, size: 0 });
});

test('defaults current paths from the parsed file list', () => {
	const result = matchVault({
		files: [
			{
				file: 'A.md',
				cards: [card('A', 'h-a', { sourceId: id })],
				fullyValid: true,
			},
		],
		state: createEmptyState(),
	});
	expect(result.files['A.md']?.newCards[0]?.cardId).toBe(id);
});


test('an orphaned card does not conflict with a live file that no longer has it', () => {
	const state = createEmptyState();
	state.cards = {
		[id]: entry(id, 'note-a', 'h-a', { file: 'A.md', status: 'orphaned' }),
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
	});
	expect(result.files['B.md']?.assignments[0]?.cardId).toBe(id);
	expect(result.ambiguous).toEqual([]);
	expect(result.orphanedIds).toEqual([]);
});

test('conflicted IDs are never offered for orphan cleanup', () => {
	const state = createEmptyState();
	state.cards = { [id]: entry(id, 'note-a', 'h-a', { file: 'A.md' }) };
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
	});
	expect(result.ambiguous.length).toBeGreaterThan(0);
	expect(result.orphanedIds).not.toContain(id);
});
