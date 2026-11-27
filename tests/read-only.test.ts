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
