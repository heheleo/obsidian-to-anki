import { expect, test } from 'bun:test';
import {
	CARD_ID_RE,
	formatCardIdComment,
	parseCardIdLine,
} from '../../src/parser/card-id';

const id = '550e8400-e29b-41d4-a716-446655440000';

test('recognizes a valid comment', () => {
	expect(CARD_ID_RE.test(id)).toBe(true);
	expect(parseCardIdLine(`<!-- anki-card: ${id} -->`)).toEqual({ id });
	expect(formatCardIdComment(id)).toBe(`<!-- anki-card: ${id} -->`);
});

test('rejects malformed comments', () => {
	expect(parseCardIdLine('<!-- anki-card: nope -->')).toEqual({
		error: 'Invalid anki-card ID',
	});
	expect(parseCardIdLine('<!-- not an id -->')).toBeNull();
});
