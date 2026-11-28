import { expect, test } from 'bun:test';
import { planMissingCardIds } from '../src/sync/uuid-insert';
import { card } from './helpers';

const first = '550e8400-e29b-41d4-a716-446655440000';
const second = '550e8400-e29b-41d4-a716-446655440001';

test('plans a distinct fresh ID for every card without one', () => {
	const generated = [first, second];
	const ids = [card('A', 'h-a', { lineEnd: 4 }), card('B', 'h-b', { lineEnd: 9 })];
	const existing = card('C', 'h-c', {
		lineEnd: 14,
		sourceId: '550e8400-e29b-41d4-a716-446655440002',
	});
	const insertions = planMissingCardIds([...ids, existing], () => generated.shift()!);
	expect(insertions).toEqual([
		{ afterLine: 4, id: first },
		{ afterLine: 9, id: second },
	]);
});

test('rejects an invalid generated ID', () => {
	expect(() =>
		planMissingCardIds([card('A', 'h-a')], () => 'nope'),
	).toThrow('Invalid anki-card ID');
});

test('rejects duplicate generated IDs', () => {
	expect(() =>
		planMissingCardIds(
			[card('A', 'h-a'), card('B', 'h-b', { lineEnd: 9 })],
			() => first,
		),
	).toThrow('Duplicate anki-card ID');
});
