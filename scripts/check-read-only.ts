import { readFileSync, readdirSync } from 'node:fs';
import { join, relative } from 'node:path';

export interface SourceFile {
	path: string;
	text: string;
}

export interface Finding {
	path: string;
	line: number;
	rule: string;
}

const RULES: Array<{ rule: string; pattern: RegExp }> = [
	{ rule: 'vault.modify', pattern: /\bvault\.modify\s*\(/ },
	{ rule: 'vault.process', pattern: /\bvault\.process\s*\(/ },
	{ rule: 'vault.append', pattern: /\bvault\.append\s*\(/ },
	{ rule: 'vault.create', pattern: /\bvault\.create\s*\(/ },
	{ rule: 'vault.delete', pattern: /\bvault\.delete\s*\(/ },
	{ rule: 'processFrontMatter', pattern: /\bprocessFrontMatter\s*\(/ },
	{ rule: 'editor.replaceSelection', pattern: /\beditor\.replaceSelection\s*\(/ },
	{ rule: 'editor.replaceRange', pattern: /\beditor\.replaceRange\s*\(/ },
	{ rule: 'editor.setValue', pattern: /\beditor\.setValue\s*\(/ },
	{ rule: 'editor.transaction', pattern: /\beditor\.transaction\s*\(/ },
	{ rule: 'vault.adapter.write', pattern: /\bvault\.adapter\.write\s*\(/ },
	{ rule: 'vault.adapter.append', pattern: /\bvault\.adapter\.append\s*\(/ },
	{ rule: 'vault.adapter.remove', pattern: /\bvault\.adapter\.remove\s*\(/ },
];

export function findForbiddenVaultWrites(
	files: SourceFile[],
	allowedPaths: ReadonlySet<string> = new Set(),
): Finding[] {
	const findings: Finding[] = [];

	for (const file of files) {
		if (allowedPaths.has(file.path.replace(/\\/g, '/'))) continue;
		const lines = file.text.split('\n');
		for (const [lineIndex, line] of lines.entries()) {
			for (const { rule, pattern } of RULES) {
				if (pattern.test(line)) {
					findings.push({ path: file.path, line: lineIndex + 1, rule });
				}
			}
		}
	}

	return findings;
}

function readSourceFiles(dir: string, root: string): SourceFile[] {
	const files: SourceFile[] = [];
	for (const entry of readdirSync(dir, { withFileTypes: true })) {
		const path = join(dir, entry.name);
		if (entry.isDirectory()) {
			if (entry.name === 'node_modules') continue;
			files.push(...readSourceFiles(path, root));
			continue;
		}
		if (!/\.(ts|svelte)$/.test(entry.name)) continue;
		files.push({ path: relative(root, path), text: readFileSync(path, 'utf8') });
	}
	return files;
}

if (import.meta.main) {
	const root = process.cwd();
	const findings = findForbiddenVaultWrites(
		readSourceFiles(join(root, 'src'), root),
		new Set([
			'src/obsidian/uuid-writer.ts',
			'src/obsidian/block-writer.ts',
		]),
	);

	if (findings.length === 0) {
		console.log('read-only check: OK');
		process.exit(0);
	}

	for (const finding of findings) {
		console.error(`${finding.path}:${finding.line}: ${finding.rule}`);
	}
	process.exit(1);
}
