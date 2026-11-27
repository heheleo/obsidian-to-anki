#!/usr/bin/env bun
/**
 * Bumps the plugin version in package.json, manifest.json and versions.json,
 * then stages the changed files and creates a git tag.
 *
 * Obsidian requires release tags to match manifest.json exactly, so the tag is
 * created without a leading "v" (e.g. `1.0.1`, not `v1.0.1`).
 *
 * Usage:
 *   bun run bump                 # patch
 *   bun run bump minor
 *   bun run bump 1.2.3
 *   bun run bump patch --no-tag  # bump without creating a git tag
 */
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';

const PACKAGE_FILE = 'package.json';
const MANIFEST_FILE = 'manifest.json';
const VERSIONS_FILE = 'versions.json';

type Increment = 'patch' | 'minor' | 'major';

interface PackageJson {
	version: string;
}

interface Manifest {
	version: string;
	minAppVersion: string;
}

type Versions = Record<string, string>;

const args = process.argv.slice(2);
const noTag = args.includes('--no-tag');
const requested = args.find((arg) => !arg.startsWith('--'));

function readJson<T>(file: string): T {
	return JSON.parse(readFileSync(file, 'utf8')) as T;
}

function writeJson(file: string, value: unknown): void {
	writeFileSync(file, `${JSON.stringify(value, null, '\t')}\n`);
}

function isIncrement(value: string): value is Increment {
	return value === 'patch' || value === 'minor' || value === 'major';
}

function bumpVersion(version: string, increment: Increment): string {
	const match = /^(\d+)\.(\d+)\.(\d+)$/.exec(version);
	if (!match) {
		throw new Error(`Invalid semantic version in package.json: ${version}`);
	}

	let major = Number(match[1]);
	let minor = Number(match[2]);
	let patch = Number(match[3]);

	if (increment === 'major') {
		major += 1;
		minor = 0;
		patch = 0;
	} else if (increment === 'minor') {
		minor += 1;
		patch = 0;
	} else {
		patch += 1;
	}

	return `${major}.${minor}.${patch}`;
}

const pkg = readJson<PackageJson>(PACKAGE_FILE);
const manifest = readJson<Manifest>(MANIFEST_FILE);
const versions = readJson<Versions>(VERSIONS_FILE);

let targetVersion: string;
if (requested === undefined) {
	targetVersion = bumpVersion(pkg.version, 'patch');
} else if (isIncrement(requested)) {
	targetVersion = bumpVersion(pkg.version, requested);
} else if (/^\d+\.\d+\.\d+$/.test(requested)) {
	targetVersion = requested;
} else {
	throw new Error(
		`Invalid version "${requested}". Use patch, minor, major, or an x.y.z version.`,
	);
}

// Update package.json and manifest.json, then record the minimum app version.
pkg.version = targetVersion;
manifest.version = targetVersion;
versions[targetVersion] = manifest.minAppVersion;

writeJson(PACKAGE_FILE, pkg);
writeJson(MANIFEST_FILE, manifest);
writeJson(VERSIONS_FILE, versions);

execFileSync('git', ['add', PACKAGE_FILE, MANIFEST_FILE, VERSIONS_FILE], {
	stdio: 'inherit',
});

if (!noTag) {
	execFileSync('git', ['tag', targetVersion], { stdio: 'inherit' });
	console.log(`Tagged ${targetVersion}`);
}

console.log(`Bumped version to ${targetVersion}`);
