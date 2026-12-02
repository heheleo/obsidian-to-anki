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
import type { SyncProgress } from '../src/sync/progress';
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

test('records one outcome entry per card and reports progress', async () => {
	const state = createEmptyState();
	state.cards.u = entry('u', 'note-u', 'h-u', {
		syncedHash: 'h-u',
		syncedFieldHashes: { Front: 'f-U', Back: 'f-back' },
	});
	const client = fakeSyncAnki({
		createNotes: async () => [
			{ index: 0, result: { noteId: 'note-new', cardIds: ['card-new'] } },
		],
		updateNote: async () => {
			throw new AnkiConnectError('editor open', {
				type: 'editorConflict',
			});
		},
	});
	const progress: SyncProgress[] = [];
	const result = await executePlan(
		emptyPlan({
			creates: [{ card: card('A', 'h-a'), cardId: 'a' }],
			updates: [
				{
					card: card('U', 'h-u2'),
					cardId: 'u',
					fieldDiff: { changedNames: ['Front'], removedNames: [] },
					tagsChanged: false,
					deckChanged: false,
				},
			],
		}),
		runtime(client, state, {
			onProgress: (event) => progress.push(event),
		}),
	);

	expect(result.entries).toEqual([
		{ cardId: 'a', action: 'created', kind: null },
		{ cardId: 'u', action: 'failed', kind: 'conflict' },
	]);
	expect(result.errors[0]).toMatchObject({
		cardId: 'u',
		kind: 'conflict',
		file: 'A.md',
	});
	expect(progress[0]).toEqual({
		phase: 'writing',
		done: 0,
		total: 2,
		current: null,
	});
	expect(progress.at(-1)?.done).toBe(2);
});

test('a zero-work plan records no outcomes and does not throw', async () => {
	const state = createEmptyState();
	const progress: SyncProgress[] = [];
	const result = await executePlan(
		emptyPlan({ skipped: 2 }),
		runtime(fakeSyncAnki({}), state, {
			onProgress: (event) => progress.push(event),
		}),
	);

	expect(result.entries).toEqual([]);
	expect(progress).toEqual([
		{ phase: 'writing', done: 0, total: 0, current: null },
	]);
});

test('an unknown write outcome appends a needsReview entry', async () => {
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

	expect(result.entries).toEqual([
		{
			cardId: plan.creates[0]!.cardId,
			action: 'needsReview',
			kind: 'unknownOutcome',
		},
	]);
});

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
	expect(result.entries).toEqual([
		{ cardId: 'a', action: 'updated', kind: null },
	]);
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
	expect(result.entries).toEqual([
		{ cardId: 'review', action: 'needsReview', kind: null },
	]);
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
	expect(result.entries).toEqual([
		{ cardId: 'a', action: 'skipped', kind: null },
	]);
	expect(state.cards.a?.status).toBe('synced');
});

function emptyPlan(overrides: Partial<SyncPlan> = {}): SyncPlan {
	return {
		creates: [],
		updates: [],
		skipped: 0,
		needsReview: [],
		modelErrors: [],
		orphanedIds: [],
		ambiguous: [],
		...overrides,
	};
}

test('creates state for a card that has never been recorded', async () => {
	const state = createEmptyState();
	const client = fakeSyncAnki({
		createNotes: async (notes) =>
			notes.map((_, index) => ({
				index,
				result: { noteId: `note-${index}`, cardIds: [`card-${index}`] },
			})),
	});
	const result = await executePlan(
		emptyPlan({
			creates: [{ card: card('A', 'h-a'), cardId: 'a' }],
		}),
		runtime(client, state),
	);

	expect(result.created).toBe(1);
	expect(state.cards.a).toMatchObject({
		id: 'a',
		file: 'A.md',
		noteId: 'note-0',
		cardIds: ['card-0'],
		status: 'synced',
		syncedHash: 'h-a',
	});
});

test('sends prepared Anki fields when the card has them', async () => {
	const state = createEmptyState();
	let fields: Record<string, string> | undefined;
	const client = fakeSyncAnki({
		createNotes: async (notes) => {
			fields = notes[0]?.fields;
			return [{ index: 0, result: { noteId: 'n', cardIds: [] } }];
		},
	});
	await executePlan(
		emptyPlan({
			creates: [
				{
					card: card('A', 'h-a', {
						fields: { Front: '**A**', Back: 'b' },
						ankiFields: { Front: '<b>A</b>', Back: 'b' },
					}),
					cardId: 'a',
				},
			],
		}),
		runtime(client, state),
	);
	expect(fields).toEqual({ Front: '<b>A</b>', Back: 'b' });
});

test('model changes are reported per card and skip unknown entries', async () => {
	const state = createEmptyState();
	state.cards.a = entry('a', 'note-a', 'h-a');
	const result = await executePlan(
		emptyPlan({
			modelErrors: [
				{ cardId: 'a', reason: 'model changed' },
				{ cardId: 'ghost', reason: 'model changed' },
			],
		}),
		runtime(fakeSyncAnki({}), state),
	);

	expect(result.failed).toBe(1);
	expect(state.cards.a?.errorKind).toBe('modelChange');
	expect(state.cards.a?.error).toBe('model changed');
	expect(result.entries).toEqual([
		{ cardId: 'a', action: 'failed', kind: 'modelChange' },
	]);
});

test('a session failure fails creates and updates without aborting the rest', async () => {
	const state = createEmptyState();
	state.cards.u = entry('u', 'note-u', 'h-u');
	let saves = 0;
	const client = fakeSyncAnki({
		ensureSession: async () => {
			throw new AnkiConnectError('offline');
		},
	});
	const result = await executePlan(
		emptyPlan({
			creates: [{ card: card('A', 'h-a'), cardId: 'new' }],
			updates: [
				{
					card: card('U', 'h-u2'),
					cardId: 'u',
					fieldDiff: { changedNames: ['Front'], removedNames: [] },
					tagsChanged: false,
					deckChanged: false,
				},
				{
					card: card('X', 'h-x2'),
					cardId: 'missing',
					fieldDiff: { changedNames: ['Front'], removedNames: [] },
					tagsChanged: false,
					deckChanged: false,
				},
			],
		}),
		runtime(client, state, {
			save: async () => {
				saves += 1;
			},
		}),
	);

	expect(result.failed).toBe(2);
	expect(state.cards.new?.status).toBe('error');
	expect(state.cards.u?.status).toBe('error');
	expect(saves).toBe(1);
});

test('a create item without a result fails only that card', async () => {
	const state = createEmptyState();
	const client = fakeSyncAnki({
		createNotes: async () => [
			{ index: 0 },
			{ index: 1, result: { noteId: 'note-1', cardIds: [] } },
			{ index: 2, error: { code: 1, message: 'bad note' } },
		],
	});
	const result = await executePlan(planWithCreates(state, 3), runtime(client, state));

	expect(result.created).toBe(1);
	expect(result.failed).toBe(2);
	expect(result.errors.map((error) => error.message)).toEqual([
		'Anki did not return a result',
		'bad note',
	]);
});

test('batches more than fifty creates per group', async () => {
	const state = createEmptyState();
	let batches = 0;
	const client = fakeSyncAnki({
		createNotes: async (notes) => {
			batches += 1;
			return notes.map((_, index) => ({
				index,
				result: { noteId: `n-${index}`, cardIds: [] },
			}));
		},
	});
	const result = await executePlan(
		planWithCreates(state, 51),
		runtime(client, state),
	);

	expect(batches).toBe(2);
	expect(result.created).toBe(51);
});

test('recreates a note that disappeared from Anki', async () => {
	const state = createEmptyState();
	state.cards.a = entry('a', 'note-a', 'h-a', {
		syncedHash: 'h-a',
		syncedFieldHashes: { Front: 'f-A', Back: 'f-back' },
	});
	const client = fakeSyncAnki({
		updateNote: async () => {
			throw new AnkiConnectError('gone', { type: 'notFound' });
		},
		createNotes: async () => [
			{ index: 0, result: { noteId: 'note-new', cardIds: ['card-new'] } },
		],
	});
	const result = await executePlan(
		emptyPlan({
			updates: [
				{
					card: card('A', 'h-a2'),
					cardId: 'a',
					fieldDiff: { changedNames: ['Front'], removedNames: [] },
					tagsChanged: false,
					deckChanged: false,
				},
			],
		}),
		runtime(client, state),
	);

	expect(result.created).toBe(1);
	expect(state.cards.a?.noteId).toBe('note-new');
	expect(state.cards.a?.status).toBe('synced');
	expect(result.entries).toEqual([
		{ cardId: 'a', action: 'created', kind: null },
	]);
});

test('a recreate without a result is reported as a failure', async () => {
	const state = createEmptyState();
	state.cards.a = entry('a', 'note-a', 'h-a', {
		syncedHash: 'h-a',
		syncedFieldHashes: { Front: 'f-A', Back: 'f-back' },
	});
	const client = fakeSyncAnki({
		updateNote: async () => {
			throw new AnkiConnectError('gone', { type: 'notFound' });
		},
		createNotes: async () => [{ index: 0 }],
	});
	const result = await executePlan(
		emptyPlan({
			updates: [
				{
					card: card('A', 'h-a2'),
					cardId: 'a',
					fieldDiff: { changedNames: ['Front'], removedNames: [] },
					tagsChanged: false,
					deckChanged: false,
				},
			],
		}),
		runtime(client, state),
	);

	expect(result.failed).toBe(1);
	expect(state.cards.a?.status).toBe('error');
});

test('does not recreate when recreation is disabled', async () => {
	const state = createEmptyState();
	state.cards.a = entry('a', 'note-a', 'h-a');
	const client = fakeSyncAnki({
		updateNote: async () => {
			throw new AnkiConnectError('gone', { type: 'notFound' });
		},
	});
	const result = await executePlan(
		emptyPlan({
			updates: [
				{
					card: card('A', 'h-a2'),
					cardId: 'a',
					fieldDiff: { changedNames: ['Front'], removedNames: [] },
					tagsChanged: false,
					deckChanged: false,
				},
			],
		}),
		runtime(client, state, { recreateMissing: false }),
	);

	expect(result.failed).toBe(1);
	expect(state.cards.a?.status).toBe('error');
});

test('a deck-only move without card IDs fails the update', async () => {
	const state = createEmptyState();
	state.cards.a = entry('a', 'note-a', 'h-a', { cardIds: [] });
	const result = await executePlan(
		emptyPlan({
			updates: [
				{
					card: card('A', 'h-a', { deck: 'Other' }),
					cardId: 'a',
					fieldDiff: { changedNames: [], removedNames: [] },
					tagsChanged: false,
					deckChanged: true,
				},
			],
		}),
		runtime(fakeSyncAnki({}), state),
	);

	expect(result.failed).toBe(1);
	expect(state.cards.a?.status).toBe('error');
});

test('falls back to stored card IDs when the update returns none', async () => {
	const state = createEmptyState();
	state.cards.a = entry('a', 'note-a', 'h-a', { cardIds: ['card-a'] });
	const moved: string[][] = [];
	const client = fakeSyncAnki({
		updateNote: async () => note([]),
		moveCards: async (ids) => {
			moved.push(ids);
			return [];
		},
	});
	await executePlan(
		emptyPlan({
			updates: [
				{
					card: card('A', 'h-a', { deck: 'Other' }),
					cardId: 'a',
					fieldDiff: { changedNames: ['Front'], removedNames: [] },
					tagsChanged: false,
					deckChanged: true,
				},
			],
		}),
		runtime(client, state),
	);

	expect(moved).toEqual([['card-a']]);
});

test('updates with missing state or no Anki note are reported', async () => {
	const state = createEmptyState();
	state.cards.b = entry('b', null, 'h-b', { status: 'new' });
	const result = await executePlan(
		emptyPlan({
			updates: ['missing', 'b'].map((id) => ({
				card: card(id.toUpperCase(), `h-${id}2`),
				cardId: id,
				fieldDiff: { changedNames: ['Front'], removedNames: [] },
				tagsChanged: false,
				deckChanged: false,
			})),
		}),
		runtime(fakeSyncAnki({}), state),
	);

	expect(result.failed).toBe(2);
	expect(result.errors.map((error) => error.message)).toEqual([
		'Missing local card state',
		'Card has no Anki note',
	]);
	expect(result.errors.map((error) => error.kind)).toEqual([
		'validation',
		'validation',
	]);
	expect(result.entries).toEqual([
		{ cardId: 'missing', action: 'failed', kind: 'validation' },
		{ cardId: 'b', action: 'failed', kind: 'validation' },
	]);
});

test('marks orphaned state only for known cards', async () => {
	const state = createEmptyState();
	state.cards.orphan = entry('orphan', 'note-o', 'h-o');
	const result = await executePlan(
		emptyPlan({ orphanedIds: ['ghost', 'orphan'] }),
		runtime(fakeSyncAnki({}), state),
	);

	expect(state.cards.orphan?.status).toBe('orphaned');
	expect(result.orphaned).toBe(2);
});

test('carries the RPC type from a failed card move', async () => {
	const state = createEmptyState();
	state.cards.a = entry('a', 'note-a', 'h-a', { cardIds: ['card-a'] });
	const result = await executePlan(
		emptyPlan({
			updates: [
				{
					card: card('A', 'h-a', { deck: 'Other' }),
					cardId: 'a',
					fieldDiff: { changedNames: [], removedNames: [] },
					tagsChanged: false,
					deckChanged: true,
				},
			],
		}),
		runtime(
			fakeSyncAnki({
				moveCards: async () => [
					{
						index: 0,
						error: {
							code: 1002,
							message: 'move failed',
							data: { type: 'conflict' },
						},
					},
				],
			}),
			state,
		),
	);

	expect(result.failed).toBe(1);
	expect(state.cards.a?.errorKind).toBe('conflict');
});

test('records skipped card outcomes supplied by the plan', async () => {
	const state = createEmptyState();
	const result = await executePlan(
		emptyPlan({ skipped: 1, skippedCards: ['s1'] }),
		runtime(fakeSyncAnki({}), state),
	);
	expect(result.entries).toContainEqual({
		cardId: 's1',
		action: 'skipped',
		kind: null,
	});
});
