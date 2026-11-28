import { describe, expect, test } from 'bun:test';
import { clearCardIndex, createEmptyState, normalizeState } from '../src/sync/state';
import { entry } from './helpers';

const validFile = (path = 'A.md') => ({ path, mtime: 1, size: 2 });

const noteType = {
	id: '1',
	name: 'Basic',
	kind: 'normal',
	fields: ['Front', 'Back'],
	clozeField: null,
};

const deck = { id: '1', name: 'Default', kind: 'normal' };

function stateWith(raw: Record<string, unknown>) {
	return normalizeState({ version: 1, files: {}, cards: {}, ...raw });
}

describe('createEmptyState', () => {
	test('creates versioned empty state', () => {
		expect(createEmptyState()).toEqual({
			version: 1,
			configRevision: 0,
			files: {},
			cards: {},
			noteTypes: {},
			decks: {},
			metadataUpdatedAt: null,
		});
	});
});

describe('normalizeState', () => {
	test('normalizes corrupt top-level state instead of throwing', () => {
		for (const raw of [
			null,
			undefined,
			[],
			'bad',
			{ version: 2, files: {}, cards: {} },
			{ version: 1, files: 'bad', cards: {} },
			{ version: 1, files: {}, cards: [] },
		]) {
			expect(normalizeState(raw)).toEqual(createEmptyState());
		}
	});

	test('keeps valid records and truncates numeric counters', () => {
		const state = stateWith({
			configRevision: 2.9,
			metadataUpdatedAt: 1234,
			files: { 'A.md': validFile() },
			cards: {
				a: entry('a', 'note-a', 'h-a', {
					syncedFieldHashes: { Front: 'f-a' },
				}),
			},
			noteTypes: { Basic: noteType },
			decks: { Default: deck },
		});

		expect(state.configRevision).toBe(2);
		expect(state.metadataUpdatedAt).toBe(1234);
		expect(state.files['A.md']).toEqual(validFile());
		expect(state.cards.a?.id).toBe('a');
		expect(state.noteTypes.Basic).toEqual(noteType);
		expect(state.decks.Default).toEqual(deck);
	});

	test('drops malformed file records', () => {
		const state = stateWith({
			files: {
				ok: validFile('ok'),
				notRecord: null,
				badMtime: { ...validFile(), mtime: '1' },
				badSize: { ...validFile(), size: null },
			},
		});

		expect(Object.keys(state.files)).toEqual(['ok']);
	});

	test('drops every malformed card shape', () => {
		const base = entry('a', 'note-a', 'h-a');
		const malformed: unknown[] = [
			null,
			{ ...base, id: 1 },
			{ ...base, file: 1 },
			{ ...base, model: 1 },
			{ ...base, deck: 1 },
			{ ...base, hash: 1 },
			{ ...base, preview: 1 },
			{ ...base, cardIds: 'x' },
			{ ...base, tags: [1] },
			{ ...base, syncedTags: 'x' },
			{ ...base, syncedFieldHashes: [] },
			{ ...base, syncedFieldHashes: { Front: 1 } },
			{ ...base, noteId: 5 },
			{ ...base, syncedHash: 5 },
			{ ...base, lastSyncedAt: 'yesterday' },
			{ ...base, error: 5 },
			{ ...base, status: 'bogus' },
			{ ...base, errorKind: 'bogus' },
		];
		for (const card of malformed) {
			expect(
				normalizeState({ version: 1, files: {}, cards: { a: card } }).cards,
			).toEqual({});
		}
	});

	test('drops malformed cached note types and decks', () => {
		const state = stateWith({
			noteTypes: {
				ok: noteType,
				notRecord: null,
				badName: { ...noteType, name: 1 },
				badKind: { ...noteType, kind: 'filtered' },
				badFields: { ...noteType, fields: [1] },
				badId: { ...noteType, id: 1 },
				badClozeField: { ...noteType, kind: 'cloze', clozeField: 2 },
			},
			decks: {
				ok: deck,
				notRecord: null,
				badName: { ...deck, name: 1 },
				badId: { ...deck, id: 1 },
				badKind: { ...deck, kind: 'virtual' },
			},
		});

		expect(Object.keys(state.noteTypes)).toEqual(['ok']);
		expect(Object.keys(state.decks)).toEqual(['ok']);
	});

	test('ignores non-record note type and deck collections', () => {
		const state = stateWith({ noteTypes: [], decks: 'bad' });
		expect(state.noteTypes).toEqual({});
		expect(state.decks).toEqual({});
	});

	test('falls back for invalid counters', () => {
		for (const configRevision of [-1, Number.NaN, '2']) {
			expect(stateWith({ configRevision }).configRevision).toBe(0);
		}
		expect(stateWith({ metadataUpdatedAt: 'now' }).metadataUpdatedAt).toBeNull();
	});
});

test('clears cards and files while preserving cached metadata', () => {
	const state = createEmptyState();
	state.cards = { a: entry('a', 'note-a', 'h-a') };
	state.files['A.md'] = { path: 'A.md', mtime: 1, size: 1 };
	state.noteTypes = { Basic: noteType };
	state.decks = { Default: deck };
	state.metadataUpdatedAt = 1234;
	clearCardIndex(state);
	expect(state.cards).toEqual({});
	expect(state.files).toEqual({});
	expect(state.noteTypes).toEqual({ Basic: noteType });
	expect(state.decks).toEqual({ Default: deck });
	expect(state.metadataUpdatedAt).toBe(1234);
});

test('loads legacy file entries with order and hashes', () => {
	const state = normalizeState({
		version: 1,
		files: {
			'A.md': {
				path: 'A.md',
				mtime: 1,
				size: 2,
				order: ['a'],
				hashes: ['h-a'],
			},
		},
		cards: {},
	});
	expect(state.files['A.md']).toEqual({ path: 'A.md', mtime: 1, size: 2 });
});
