import { existsSync } from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dir, '..');
const LCOV_PATH = path.join(ROOT, 'coverage', 'lcov.info');
const BUNFIG_PATH = path.join(ROOT, 'bunfig.toml');
const SOURCE_PATTERN = 'src/**/*.{ts,svelte}';

interface Bunfig {
	test?: { coveragePathIgnorePatterns?: string[] };
}

function toPosix(value: string): string {
	return value.split(path.sep).join('/');
}

/** Reads the `SF:` entries out of an lcov report into repo-relative paths. */
export function measuredFiles(lcov: string): Set<string> {
	return new Set(
		lcov
			.split(/\r?\n/)
			.filter((line) => line.startsWith('SF:'))
			.map((line) => toPosix(line.slice(3).trim())),
	);
}

/**
 * Returns in-scope source files that never appear in the coverage report.
 * bun:test only measures modules that a test loads, so an untested file would
 * otherwise be invisible to the threshold instead of failing it.
 */
export function missingFromCoverage(
	files: string[],
	ignorePatterns: string[],
	measured: ReadonlySet<string>,
): string[] {
	const ignored = ignorePatterns.map((pattern) => new Bun.Glob(pattern));
	return files
		.map(toPosix)
		.filter(
			(file) =>
				!ignored.some((glob) => glob.match(file)) && !measured.has(file),
		)
		.sort();
}

if (import.meta.main) {
	if (!existsSync(LCOV_PATH)) {
		console.error(
			'No coverage report found. Run "bun run test:coverage" first.',
		);
		process.exit(1);
	}

	const config = Bun.TOML.parse(
		await Bun.file(BUNFIG_PATH).text(),
	) as Bunfig;
	const ignorePatterns = config.test?.coveragePathIgnorePatterns ?? [];
	const files = [
		...new Bun.Glob(SOURCE_PATTERN).scanSync({ cwd: ROOT }),
	];
	const measured = measuredFiles(await Bun.file(LCOV_PATH).text());
	const missing = missingFromCoverage(files, ignorePatterns, measured);

	if (missing.length > 0) {
		console.error('These in-scope source files are missing from coverage:');
		for (const file of missing) console.error(`  ${file}`);
		console.error(
			'Import them from a test (directly or via a module under test) so bun:test measures them.',
		);
		process.exit(1);
	}

	console.log(
		`Coverage includes all ${files.length} in-scope source files.`,
	);
}
