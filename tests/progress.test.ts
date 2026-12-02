import { expect, test } from 'bun:test';
import { ProgressTracker, type SyncProgress } from '../src/sync/progress';

test('reports writing progress from zero to total', () => {
	const seen: Array<{ done: number; total: number | null }> = [];
	const tracker = new ProgressTracker(3, (progress) =>
		seen.push({ done: progress.done, total: progress.total }),
	);
	tracker.advance({ preview: 'cat', deck: 'Japanese' });
	tracker.advance();
	expect(seen).toEqual([
		{ done: 1, total: 3 },
		{ done: 2, total: 3 },
	]);
});

test('reports the writing phase and keeps the last current card', () => {
	const seen: SyncProgress[] = [];
	const tracker = new ProgressTracker(2, (progress) => seen.push(progress));
	tracker.advance({ preview: 'cat', deck: 'Japanese' });
	tracker.advance();

	expect(seen[0]).toEqual({
		phase: 'writing',
		done: 1,
		total: 2,
		current: { preview: 'cat', deck: 'Japanese' },
	});
	expect(seen[1]?.current).toEqual({ preview: 'cat', deck: 'Japanese' });
});

test('clamps done to the total', () => {
	const seen: SyncProgress[] = [];
	const tracker = new ProgressTracker(1, (progress) => seen.push(progress));
	tracker.advance();
	tracker.advance();

	expect(seen.map((progress) => progress.done)).toEqual([1, 1]);
});

test('a zero total reports without throwing', () => {
	const seen: SyncProgress[] = [];
	const tracker = new ProgressTracker(0, (progress) => seen.push(progress));
	expect(() => tracker.advance()).not.toThrow();
	expect(seen).toEqual([
		{ phase: 'writing', done: 0, total: 0, current: null },
	]);
});
