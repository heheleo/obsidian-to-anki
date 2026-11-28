import { expect, test } from 'bun:test';
import { planMissingCardIds } from '../src/sync/uuid-insert';
import { card } from './helpers';

test('maps missing IDs by card and ignores cards that already have one', () => {
	const legacy = card('legacy', 'h-legacy', {
		lineEnd: 5,
		sourceId: null,
	});
	const already = card('already', 'h-already', {
		lineEnd: 10,
		sourceId: '550e8400-e29b-41d4-a716-446655440000',
	});
	const oldId = '550e8400-e29b-41d4-a716-446655440001';
	const insertions = planMissingCardIds(
		[legacy, already],
		[{ card: legacy, cardId: oldId }],
		[],
	);
	expect(insertions).toEqual([{ afterLine: 5, id: oldId }]);
});

test('migrates a legacy card by writing its existing UUID', async () => {
	const { parse: parseYaml } = await import('yaml');
	const { parseNoteFile } = await import('../src/parser/parse-note');
	const { matchFile } = await import('../src/sync/matcher');
	const { insertCardIdComments } = await import('../src/sync/uuid-insert');
	const { createEmptyState } = await import('../src/sync/state');
	const { entry } = await import('./helpers');
	const noteTypes = new Map([
		[
			'Basic',
			{
				name: 'Basic',
				kind: 'normal' as const,
				fields: ['Front', 'Back'],
				clozeField: null,
			},
		],
	]);
	const ctx = {
		sourcePath: 'A.md',
		defaults: { deck: 'Default', model: 'Basic', tags: [] },
		noteTypes,
		parseYaml,
	};
	const text = '```anki\nFront: A\nBack: B\n```\n';
	const parsed = await parseNoteFile(text, ctx);
	const oldID = '550e8400-e29b-41d4-a716-446655440000';
	const state = createEmptyState();
	state.cards[oldID] = entry(oldID, 'note-a', parsed.cards[0]!.hash);
	state.files['A.md'] = {
		path: 'A.md',
		mtime: 1,
		size: 1,
		order: [oldID],
		hashes: [parsed.cards[0]!.hash],
	};

	const first = matchFile({
		file: 'A.md',
		cards: parsed.cards,
		previous: state.files['A.md'],
		cardsById: state.cards,
		fullyValid: true,
		generateId: () => 'generated',
	});
	const insertions = planMissingCardIds(
		parsed.cards,
		first.assignments,
		first.newCards,
	);
	expect(insertions).toEqual([{ afterLine: 4, id: oldID }]);

	const updated = insertCardIdComments(text, insertions);
	const reparsed = await parseNoteFile(updated, ctx);
	expect(reparsed.cards[0]?.sourceId).toBe(oldID);
	const second = matchFile({
		file: 'A.md',
		cards: reparsed.cards,
		previous: state.files['A.md'],
		cardsById: state.cards,
		fullyValid: true,
		generateId: () => 'generated',
	});
	expect(second.assignments[0]?.cardId).toBe(oldID);
	expect(second.newCards).toEqual([]);
});

test('uses a moved-card ID override instead of a generated ID', () => {
	const legacy = card('legacy', 'h-legacy', {
		lineEnd: 5,
		sourceId: null,
	});
	const moved = '550e8400-e29b-41d4-a716-446655440000';
	const insertions = planMissingCardIds(
		[legacy],
		[],
		[{ card: legacy, cardId: 'generated' }],
		new Map([[legacy, moved]]),
	);
	expect(insertions).toEqual([{ afterLine: 5, id: moved }]);
});

test('rejects an invalid ID before writing a comment', () => {
	const legacy = card('legacy', 'h-legacy', {
		lineEnd: 5,
		sourceId: null,
	});
	expect(() =>
		planMissingCardIds(
			[legacy],
			[{ card: legacy, cardId: 'not-a-uuid' }],
			[],
		),
	).toThrow('Invalid anki-card ID');
});
