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
	const insertions = planMissingCardIds(
		[legacy, already],
		[{ card: legacy, cardId: 'old-id' }],
		[],
	);
	expect(insertions).toEqual([{ afterLine: 5, id: 'old-id' }]);
});
