import { expect, test } from 'bun:test';
import { AnkiConnectError } from '../src/anki/errors';
import type { AnkiNote, NoteCreationItem } from '../src/anki/types';
import { createEmptyState } from '../src/sync/state';
import type { PersistedState } from '../src/types';
import {
	executePlan,
	type SyncAnki,
	type SyncRuntime,
} from '../src/sync/engine';
import type { SyncPlan } from '../src/sync/plan';
import { card, entry } from './helpers';

function runtime(
	client: SyncAnki,
	state: PersistedState,
	overrides: Partial<SyncRuntime> = {},
): SyncRuntime {
	return {
		client,
		state,
		save: async () => {},
		now: () => 0,
		concurrency: 2,
		recreateMissing: true,
		...overrides,
	};
}

function planWithCreates(state: PersistedState, count: number): SyncPlan {
	const creates = Array.from({ length: count }, (_, index) => {
		const id = `id-${index}`;
		const value = card(`C${index}`, `h-C${index}`);
		state.cards[id] = entry(id, null, value.hash, { status: 'new' });
		return { card: value, cardId: id };
	});
	return {
		creates,
		updates: [],
		skipped: 0,
		needsReview: [],
		modelErrors: [],
		orphanedIds: [],
		ambiguous: [],
	};
}

function note(cardIds: string[] = []): AnkiNote {
	return {
		id: 'note',
		noteType: { id: '1', name: 'Basic' },
		fields: {},
		tags: [],
		cardIds,
		modifiedAt: '',
	};
}

function fakeSyncAnki(overrides: Partial<SyncAnki>): SyncAnki {
	return {
		ensureSession: async () => {},
		ensureDecks: async () => {},
		createNotes: async () => [],
		updateNote: async () => note(),
		moveCards: async () => [],
		...overrides,
	};
}

test('creates notes in batches and stores returned note IDs', async () => {
	const state = createEmptyState();
	const client = fakeSyncAnki({
		createNotes: async (notes) =>
			notes.map((_, index): NoteCreationItem => ({
				index,
				result: { noteId: `note-${index}`, cardIds: [`card-${index}`] },
			})),
	});
	const plan = planWithCreates(state, 3);
	const result = await executePlan(plan, runtime(client, state));
	expect(result.created).toBe(3);
	expect(state.cards[plan.creates[0]!.cardId]?.noteId).toBe('note-0');
});

test('a timed-out write becomes needsReview and is not retried', async () => {
	const state = createEmptyState();
	const client = fakeSyncAnki({
		createNotes: async () => {
			throw new AnkiConnectError('unknown outcome', {
				type: 'unknownOutcome',
			});
		},
	});
	const plan = planWithCreates(state, 1);
	const result = await executePlan(plan, runtime(client, state));
	expect(result.needsReview).toBe(1);
	expect(state.cards[plan.creates[0]!.cardId]?.status).toBe('needsReview');
});

test('updates only changed fields and changed tags', async () => {
	const state = createEmptyState();
	const previous = entry('a', 'note-a', 'h-a', {
		syncedHash: 'h-a',
		syncedFieldHashes: { Front: 'f-A', Back: 'f-old' },
		syncedTags: [],
	});
	state.cards.a = previous;
	const current = card('A', 'h-a2', {
		fields: { Front: 'A', Back: 'new' },
		fieldHashes: { Front: 'f-A', Back: 'f-new' },
		tags: ['jp'],
	});
	const patches: Array<{ id: string; patch: unknown }> = [];
	const client = fakeSyncAnki({
		updateNote: async (id, patch) => {
			patches.push({ id, patch });
			return note(['card-a']);
		},
	});
	const plan: SyncPlan = {
		creates: [],
		updates: [
			{
				card: current,
				cardId: 'a',
				fieldDiff: {
					changedNames: ['Back'],
					removedNames: [],
				},
				tagsChanged: true,
				deckChanged: false,
			},
		],
		skipped: 0,
		needsReview: [],
		modelErrors: [],
		orphanedIds: [],
		ambiguous: [],
	};
	const result = await executePlan(plan, runtime(client, state));
	expect(result.updated).toBe(1);
	expect(patches[0]?.patch).toEqual({
		fields: { Back: 'new' },
		tags: ['jp'],
	});
});

test('moves cards when the deck changes', async () => {
	const state = createEmptyState();
	const previous = entry('a', 'note-a', 'h-a', {
		syncedHash: 'h-a',
		syncedFieldHashes: { Front: 'f-A', Back: 'f-back' },
		cardIds: ['card-a'],
	});
	state.cards.a = previous;
	const current = card('A', 'h-a2', { deck: 'Other' });
	const moves: Array<{ ids: string[]; deck: string }> = [];
	const client = fakeSyncAnki({
		updateNote: async () => note(['card-a']),
		moveCards: async (ids, deck) => {
			moves.push({ ids, deck });
			return [];
		},
	});
	const plan: SyncPlan = {
		creates: [],
		updates: [
			{
				card: current,
				cardId: 'a',
				fieldDiff: {
					changedNames: [],
					removedNames: [],
				},
				tagsChanged: false,
				deckChanged: true,
			},
		],
		skipped: 0,
		needsReview: [],
		modelErrors: [],
		orphanedIds: [],
		ambiguous: [],
	};
	await executePlan(plan, runtime(client, state));
	expect(moves).toEqual([{ ids: ['card-a'], deck: 'Other' }]);
});

test('editorConflict fails only one card', async () => {
	const state = createEmptyState();
	state.cards.a = entry('a', 'note-a', 'h-a');
	state.cards.b = entry('b', 'note-b', 'h-b');
	const client = fakeSyncAnki({
		updateNote: async (id) => {
			if (id === 'note-a') {
				throw new AnkiConnectError('editor open', {
					type: 'editorConflict',
				});
			}
			return note(['card-b']);
		},
	});
	const updates = ['a', 'b'].map((id) => ({
		card: card(id.toUpperCase(), `h-${id}2`),
		cardId: id,
		fieldDiff: {
			changedNames: ['Front'],
			removedNames: [],
		},
		tagsChanged: false,
		deckChanged: false,
	}));
	const result = await executePlan(
		{
			creates: [],
			updates,
			skipped: 0,
			needsReview: [],
			modelErrors: [],
			orphanedIds: [],
			ambiguous: [],
		},
		runtime(client, state),
	);
	expect(result.failed).toBe(1);
	expect(result.updated).toBe(1);
	expect(state.cards.a?.status).toBe('error');
	expect(state.cards.b?.status).toBe('synced');
});

test('never exceeds the configured concurrency', async () => {
	const state = createEmptyState();
	const updates = Array.from({ length: 4 }, (_, index) => {
		const id = `a${index}`;
		state.cards[id] = entry(id, `note-${index}`, `h-${index}`);
		return {
			card: card(`A${index}`, `h-${index}2`),
			cardId: id,
				fieldDiff: {
				changedNames: ['Front'],
				removedNames: [],
			},
			tagsChanged: false,
			deckChanged: false,
		};
	});
	let active = 0;
	let maxActive = 0;
	const client = fakeSyncAnki({
		updateNote: async () => {
			active += 1;
			maxActive = Math.max(maxActive, active);
			await Promise.resolve();
			active -= 1;
			return note();
		},
	});
	await executePlan(
		{
			creates: [],
			updates,
			skipped: 0,
			needsReview: [],
			modelErrors: [],
			orphanedIds: [],
			ambiguous: [],
		},
		runtime(client, state, { concurrency: 2 }),
	);
	expect(maxActive).toBeLessThanOrEqual(2);
});

test('saves state after successful batches', async () => {
	const state = createEmptyState();
	let saves = 0;
	const client = fakeSyncAnki({
		createNotes: async (notes) =>
			notes.map((_, index) => ({
				index,
				result: { noteId: `note-${index}`, cardIds: [] },
			})),
	});
	await executePlan(
		planWithCreates(state, 3),
		runtime(client, state, { save: async () => { saves += 1; } }),
	);
	expect(saves).toBeGreaterThan(0);
});

test('an empty plan makes no Anki calls and keeps review data', async () => {
	const state = createEmptyState();
	state.cards.orphan = entry('orphan', 'note-o', 'h-o');
	let calls = 0;
	const client = fakeSyncAnki({
		ensureSession: async () => {
			calls += 1;
		},
		ensureDecks: async () => {
			calls += 1;
		},
	});
	const result = await executePlan(
		{
			creates: [],
			updates: [],
			skipped: 2,
			needsReview: ['review'],
			modelErrors: [],
			orphanedIds: ['orphan'],
			ambiguous: [{ file: 'A.md', lineStart: 3, reason: 'x' }],
		},
		runtime(client, state),
	);
	expect(calls).toBe(0);
	expect(result).toMatchObject({
		skipped: 2,
		needsReview: 1,
		needsReviewIds: ['review'],
		orphaned: 1,
		ambiguous: [{ file: 'A.md', lineStart: 3, reason: 'x' }],
	});
	expect(state.cards.orphan?.status).toBe('orphaned');
});

test('a deck failure is reported per card instead of aborting the sync', async () => {
	const state = createEmptyState();
	const client = fakeSyncAnki({
		ensureDecks: async () => {
			throw new AnkiConnectError('deck missing', { type: 'notFound' });
		},
	});
	const plan = planWithCreates(state, 2);
	const result = await executePlan(plan, runtime(client, state));
	expect(result.failed).toBe(2);
	expect(state.cards[plan.creates[0]!.cardId]?.status).toBe('error');
});

test('a timed-out recreate is moved to needsReview with an id', async () => {
	const state = createEmptyState();
	state.cards.a = entry('a', 'note-a', 'h-a', {
		syncedHash: 'h-a',
		syncedFieldHashes: { Front: 'f-A', Back: 'f-back' },
	});
	const client = fakeSyncAnki({
		updateNote: async () => {
			throw new AnkiConnectError('gone', { type: 'notFound' });
		},
		createNotes: async () => {
			throw new AnkiConnectError('unknown outcome', {
				type: 'unknownOutcome',
			});
		},
	});
	const plan: SyncPlan = {
		creates: [],
		updates: [
			{
				card: card('A', 'h-a2'),
				cardId: 'a',
				fieldDiff: { changedNames: ['Front'], removedNames: [] },
				tagsChanged: false,
				deckChanged: false,
			},
		],
		skipped: 0,
		needsReview: [],
		modelErrors: [],
		orphanedIds: [],
		ambiguous: [],
	};
	const result = await executePlan(plan, runtime(client, state));
	expect(result.needsReview).toBe(1);
	expect(result.needsReviewIds).toEqual(['a']);
	expect(state.cards.a?.status).toBe('needsReview');
});

test('a failed card move marks the update as failed', async () => {
	const state = createEmptyState();
	const previous = entry('a', 'note-a', 'h-a', {
		syncedHash: 'h-a',
		syncedFieldHashes: { Front: 'f-A', Back: 'f-back' },
		cardIds: ['card-a'],
	});
	state.cards.a = previous;
	const client = fakeSyncAnki({
		updateNote: async () => note(['card-a']),
		moveCards: async () => [
			{ index: 0, error: { code: 1002, message: 'move failed' } },
		],
	});
	const plan: SyncPlan = {
		creates: [],
		updates: [
			{
				card: card('A', 'h-a2', { deck: 'Other' }),
				cardId: 'a',
				fieldDiff: { changedNames: [], removedNames: [] },
				tagsChanged: false,
				deckChanged: true,
			},
		],
		skipped: 0,
		needsReview: [],
		modelErrors: [],
		orphanedIds: [],
		ambiguous: [],
	};
	const result = await executePlan(plan, runtime(client, state));
	expect(result.failed).toBe(1);
	expect(state.cards.a?.status).toBe('error');
});

test('does not send an empty note patch', async () => {
	const state = createEmptyState();
	const previous = entry('a', 'note-a', 'h-a', {
		syncedHash: 'h-a',
		syncedFieldHashes: { Front: 'f-A', Back: 'f-back' },
	});
	state.cards.a = previous;
	let updates = 0;
	const client = fakeSyncAnki({
		updateNote: async (_id, patch) => {
			updates += 1;
			if (!patch.fields && !patch.tags) {
				throw new Error('empty patch');
			}
			return note();
		},
	});
	const plan: SyncPlan = {
		creates: [],
		updates: [
			{
				card: card('A', 'h-a2'),
				cardId: 'a',
				entry: previous,
				fieldDiff: { changed: {}, changedNames: [], removedNames: [] },
				tagsChanged: false,
				deckChanged: false,
			},
		],
		skipped: 0,
		needsReview: [],
		modelErrors: [],
		orphanedIds: [],
		ambiguous: [],
	};
	const result = await executePlan(plan, runtime(client, state));
	expect(updates).toBe(0);
	expect(result.failed).toBe(0);
	expect(state.cards.a?.status).toBe('synced');
});
