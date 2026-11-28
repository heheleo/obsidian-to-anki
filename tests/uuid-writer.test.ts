import { expect, test } from 'bun:test';
import type { App, TFile } from 'obsidian';
import { writeCardIds } from '../src/obsidian/uuid-writer';

const id = '550e8400-e29b-41d4-a716-446655440000';
const text = '```anki\nFront: A\nBack: B\n```\n';

test('uses any open editor for the file, not only the active editor', async () => {
	let next = text;
	const app = {
		workspace: {
			getLeavesOfType: () => [
				{
					view: {
						file: { path: 'A.md' },
						editor: {
							getValue: () => next,
							setValue: (value: string) => {
								next = value;
							},
						},
					},
				},
			],
		},
		vault: {
			process: async () => {
				throw new Error('disk write should not run for an open editor');
			},
		},
	} as unknown as App;
	const file = { path: 'A.md' } as TFile;
	await writeCardIds(app, file, [{ afterLine: 4, id }]);
	expect(next).toContain(`<!-- anki-card: ${id} -->`);
});

test('falls back to vault.process when no editor is open', async () => {
	let next = text;
	const app = {
		workspace: { getLeavesOfType: () => [] },
		vault: {
			process: async (
				_file: TFile,
				update: (data: string) => string,
			) => {
				next = update(next);
			},
		},
	} as unknown as App;
	const file = { path: 'A.md' } as TFile;
	await writeCardIds(app, file, [{ afterLine: 4, id }]);
	expect(next).toContain(`<!-- anki-card: ${id} -->`);
});
