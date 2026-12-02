import { expect, test } from 'bun:test';
import { planSync } from '../src/sync/plan';
import { card, entry } from './helpers';

test('plans a create for a new card and a skip for an unchanged one', () => {
	const plan = planSync({
		assignments: [{ card: card('A', 'h-a'), cardId: 'a' }],
		newCards: [{ card: card('B', 'h-b'), cardId: 'b' }],
		cardsById: {
			a: entry('a', 'note-a', 'h-a', {
				syncedFieldHashes: { Front: 'f-A', Back: 'f-back' },
			}),
		},
		orphanedIds: [],
		ambiguous: [],
	});
	expect(plan.updates).toEqual([]);
	expect(plan.skipped).toBe(1);
	expect(plan.skippedCards).toEqual(['a']);
	expect(plan.creates.map((c) => c.cardId)).toEqual(['b']);
});

test('plans only changed fields and changed tags', () => {
	const current = card('A', 'h-a2', {
		fields: { Front: 'A', Back: 'new' },
		fieldHashes: { Front: 'f-A', Back: 'f-new' },
		tags: ['jp'],
	});
	const previous = entry('a', 'note-a', 'h-a', {
		syncedHash: 'h-a',
		syncedFieldHashes: { Front: 'f-A', Back: 'f-old' },
		syncedTags: [],
	});
	const plan = planSync({
		assignments: [{ card: current, cardId: 'a' }],
		newCards: [],
		cardsById: { a: previous },
		orphanedIds: [],
		ambiguous: [],
	});
	expect(plan.updates[0]?.fieldDiff.changedNames).toEqual(['Back']);
	expect(plan.updates[0]?.tagsChanged).toBe(true);
});

test('detects a deck change', () => {
	const current = card('A', 'h-a2', { deck: 'Other' });
	const previous = entry('a', 'note-a', 'h-a', {
		syncedHash: 'h-a',
		syncedFieldHashes: { Front: 'f-A', Back: 'f-back' },
	});
	const plan = planSync({
		assignments: [{ card: current, cardId: 'a' }],
		newCards: [],
		cardsById: { a: previous },
		orphanedIds: [],
		ambiguous: [],
	});
	expect(plan.updates[0]?.deckChanged).toBe(true);
});

test('reports a model change instead of planning an update', () => {
	const current = card('A', 'h-a2', { model: 'Cloze' });
	const previous = entry('a', 'note-a', 'h-a', {
		syncedHash: 'h-a',
		syncedFieldHashes: { Front: 'f-A', Back: 'f-back' },
	});
	const plan = planSync({
		assignments: [{ card: current, cardId: 'a' }],
		newCards: [],
		cardsById: { a: previous },
		orphanedIds: [],
		ambiguous: [],
	});
	expect(plan.modelErrors[0]?.cardId).toBe('a');
	expect(plan.updates).toEqual([]);
});

test('does not plan a needsReview card', () => {
	const current = card('A', 'h-a2');
	const previous = entry('a', 'note-a', 'h-a', {
		status: 'needsReview',
		errorKind: 'unknownOutcome',
	});
	const plan = planSync({
		assignments: [{ card: current, cardId: 'a' }],
		newCards: [],
		cardsById: { a: previous },
		orphanedIds: [],
		ambiguous: [],
	});
	expect(plan.updates).toEqual([]);
	expect(plan.needsReview).toEqual(['a']);
});

test('passes orphan and ambiguity data through', () => {
	const plan = planSync({
		assignments: [],
		newCards: [],
		cardsById: {},
		orphanedIds: ['orphan'],
		ambiguous: [{ file: 'A.md', lineStart: 3, reason: 'x' }],
	});
	expect(plan.orphanedIds).toEqual(['orphan']);
	expect(plan.ambiguous).toHaveLength(1);
});

test('retries a create when the local card never got an Anki note', () => {
	const current = card('A', 'h-a');
	const previous = entry('a', null, 'h-a', {
		status: 'error',
		errorKind: 'connection',
	});
	const plan = planSync({
		assignments: [{ card: current, cardId: 'a' }],
		newCards: [],
		cardsById: { a: previous },
		orphanedIds: [],
		ambiguous: [],
	});
	expect(plan.creates).toEqual([{ card: current, cardId: 'a' }]);
	expect(plan.updates).toEqual([]);
});

test('treats an assignment without local state as a create', () => {
	const current = card('A', 'h-a');
	const plan = planSync({
		assignments: [{ card: current, cardId: 'a' }],
		newCards: [],
		cardsById: {},
		orphanedIds: [],
		ambiguous: [],
	});
	expect(plan.creates).toEqual([{ card: current, cardId: 'a' }]);
	expect(plan.updates).toEqual([]);
});
