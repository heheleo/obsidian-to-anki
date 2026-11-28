import { expect, test } from 'bun:test';
import type { App, TFile } from 'obsidian';
import { writeBlockBody } from '../src/obsidian/block-writer';

const text = ['```anki', 'Front: old', '```', 'Tail'].join('\n');

test('writes through an open editor', async () => {
	let current = text;
	const app = {
		workspace: {
			getLeavesOfType: () => [
				{
					view: {
						file: { path: 'A.md' },
						editor: {
							getValue: () => current,
							setValue: (value: string) => {
								current = value;
							},
						},
					},
				},
			],
		},
		vault: { process: async () => undefined },
	} as unknown as App;
	await writeBlockBody(app, { path: 'A.md' } as TFile, 1, 3, 'Front: new', 'Front: old');
	expect(current).toBe(['```anki', 'Front: new', '```', 'Tail'].join('\n'));
});

test('falls back to the vault when no editor is open', async () => {
	let disk = text;
	const app = {
		workspace: { getLeavesOfType: () => [] },
		vault: {
			process: async (_file: TFile, update: (data: string) => string) => {
				disk = update(disk);
			},
		},
	} as unknown as App;
	await writeBlockBody(app, { path: 'A.md' } as TFile, 1, 3, 'Front: new', 'Front: old');
	expect(disk).toBe(['```anki', 'Front: new', '```', 'Tail'].join('\n'));
});
