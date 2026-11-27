import { expect, test } from 'bun:test';
import { retryableFilePaths } from '../src/sync/retry';
import { entry } from './helpers';

test('collects only files with retryable errors', () => {
	const paths = retryableFilePaths({
		a: entry('a', 'note-a', 'h-a', {
			file: 'A.md',
			status: 'error',
			errorKind: 'connection',
		}),
		b: entry('b', 'note-b', 'h-b', {
			file: 'B.md',
			status: 'error',
			errorKind: 'modelChange',
		}),
		c: entry('c', 'note-c', 'h-c', {
			file: 'C.md',
			status: 'needsReview',
			errorKind: 'unknownOutcome',
		}),
		d: entry('d', 'note-d', 'h-d', { file: 'D.md', status: 'synced' }),
	});
	expect([...paths]).toEqual(['A.md']);
});
