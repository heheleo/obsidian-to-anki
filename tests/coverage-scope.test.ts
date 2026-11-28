import { expect, test } from 'bun:test';
import {
	measuredFiles,
	missingFromCoverage,
} from '../scripts/check-coverage';

test('reads measured files from an lcov report', () => {
	const lcov = [
		'TN:',
		'SF:src/anki/client.ts',
		'FNF:3',
		'end_of_record',
		'SF:src/settings.ts',
		'end_of_record',
	].join('\n');
	expect(measuredFiles(lcov)).toEqual(
		new Set(['src/anki/client.ts', 'src/settings.ts']),
	);
});

test('reports only in-scope files without a coverage entry', () => {
	expect(
		missingFromCoverage(
			[
				'src/anki/client.ts',
				'src/main.ts',
				'src/obsidian/sync-service.ts',
				'src/sync/state.ts',
				'src/types.ts',
				'src/ui/CardWidget.svelte',
			],
			[
				'src/main.ts',
				'src/obsidian/**',
				'src/types.ts',
				'src/ui/CardWidget.svelte',
			],
			new Set(['src/anki/client.ts']),
		),
	).toEqual(['src/sync/state.ts']);
});

test('returns nothing when every in-scope file is measured', () => {
	expect(
		missingFromCoverage(
			['src/settings.ts', 'src/main.ts'],
			['src/main.ts'],
			new Set(['src/settings.ts']),
		),
	).toEqual([]);
});
