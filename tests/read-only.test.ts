import { expect, test } from 'bun:test';
import { findForbiddenVaultWrites } from '../scripts/check-read-only';

test('flags a vault.modify call', () => {
	const findings = findForbiddenVaultWrites([
		{ path: 'src/x.ts', text: 'await this.app.vault.modify(file, "x");' },
	]);
	expect(findings).toEqual([
		{ path: 'src/x.ts', line: 1, rule: 'vault.modify' },
	]);
});

test('allows reads and UI-only rendering', () => {
	expect(
		findForbiddenVaultWrites([
			{
				path: 'src/ok.ts',
				text: 'await this.app.vault.cachedRead(file);\nMarkdownRenderer.render(app, "x", el, path, plugin);',
			},
		]),
	).toEqual([]);
});


test('allows only the UUID writer to mutate the vault', () => {
	const files = [
		{
			path: 'src/obsidian/uuid-writer.ts',
			text: 'await app.vault.process(file, (data) => data);',
		},
		{
			path: 'src/obsidian/other.ts',
			text: 'await app.vault.process(file, (data) => data);',
		},
	];
	expect(
		findForbiddenVaultWrites(files, new Set(['src/obsidian/uuid-writer.ts'])),
	).toEqual([
		{
			path: 'src/obsidian/other.ts',
			line: 1,
			rule: 'vault.process',
		},
	]);
});


test('normalizes Windows separators in the allowlist', () => {
	expect(
		findForbiddenVaultWrites(
			[
				{
					path: 'src\\obsidian\\uuid-writer.ts',
					text: 'await app.vault.process(file, (data) => data);',
				},
			],
			new Set(['src/obsidian/uuid-writer.ts']),
		),
	).toEqual([]);
});
