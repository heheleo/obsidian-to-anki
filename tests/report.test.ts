import { expect, test } from 'bun:test';
import { formatSyncReport } from '../src/sync/report';

test('formats counts and failures', () => {
	expect(
		formatSyncReport({
			created: 2,
			updated: 1,
			skipped: 5,
			failed: 1,
			needsReview: 0,
			orphaned: 3,
			errors: [
				{ cardId: null, message: 'deck not found', kind: 'connection' },
			],
			entries: [],
		}),
	).toContain('2 created, 1 updated, 5 skipped, 1 failed');
});
