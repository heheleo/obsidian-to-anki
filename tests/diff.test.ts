import { expect, test } from 'bun:test';
import { diffFields, tagsChanged } from '../src/sync/diff';
import { card, entry } from './helpers';

test('reports changed and removed fields', () => {
	const previous = entry('a', 'note-a', 'h-a', {
		syncedFieldHashes: { Front: 'f-A', Back: 'f-back', Gone: 'f-gone' },
	});
	const current = card('A', 'h-a2', {
		fields: { Front: 'A', Back: 'new' },
		fieldHashes: { Front: 'f-A', Back: 'f-new' },
	});

	expect(diffFields(current, previous)).toEqual({
		changedNames: ['Back'],
		removedNames: ['Gone'],
	});
});

test('detects a tag swap with the same number of tags', () => {
	const previous = entry('a', 'note-a', 'h-a', { syncedTags: ['jp'] });
	expect(tagsChanged(card('A', 'h-a2', { tags: ['verbs'] }), previous)).toBe(
		true,
	);
	expect(tagsChanged(card('A', 'h-a2', { tags: ['jp'] }), previous)).toBe(
		false,
	);
	expect(tagsChanged(card('A', 'h-a2', { tags: [] }), previous)).toBe(true);
});
