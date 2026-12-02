import { expect, test } from 'bun:test';
import { relativeTime } from '../src/utils/relative-time';

test('formats recent and older timestamps', () => {
	const now = Date.UTC(2026, 10, 28, 12, 0, 0);
	expect(relativeTime(null, now)).toBe('Not synced yet');
	expect(relativeTime(now - 20_000, now)).toBe('just now');
	expect(relativeTime(now - 120_000, now)).toBe('2 min ago');
	expect(relativeTime(now - 3 * 3_600_000, now)).toBe('3 h ago');
	expect(relativeTime(now - 26 * 3_600_000, now)).toBe('yesterday');
});

test('handles the minute, hour, and day boundaries', () => {
	const now = Date.UTC(2026, 10, 28, 12, 0, 0);
	expect(relativeTime(now - 44_000, now)).toBe('just now');
	expect(relativeTime(now - 45_000, now)).toBe('1 min ago');
	expect(relativeTime(now - 59 * 60_000, now)).toBe('59 min ago');
	expect(relativeTime(now - 47 * 3_600_000, now)).toBe('yesterday');
});

test('falls back to a short date after 48 hours', () => {
	const now = Date.UTC(2026, 10, 28, 12, 0, 0);
	const older = relativeTime(now - 72 * 3_600_000, now);
	expect(older).not.toContain('ago');
	expect(older).not.toBe('yesterday');
	expect(older).not.toBe('Not synced yet');
	expect(older.length).toBeGreaterThan(0);
});
