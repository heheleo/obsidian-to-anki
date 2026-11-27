# Obsidian → Anki MVP Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use subagent-driven-development (recommended) or executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build a desktop Obsidian plugin that renders one Svelte card per fenced `anki` block and incrementally pushes cards to Anki through AnkiConnect API v1.

**Architecture:** Pure parser/matcher/planner modules own all identity and diff logic; Obsidian APIs are kept at the edges. An injected AnkiConnect transport makes the client testable without a server. Sync is explicit, one-way, and write-only in the normal path.

**Tech Stack:** TypeScript, Bun, esbuild, Svelte 5, `esbuild-svelte`, `svelte-check`, Obsidian API, AnkiConnect API v1 (JSON-RPC 2.0).

**Spec:** `docs/superpowers/specs/2026-11-28-obsidian-anki-design.md`

## Global Constraints

- Bun is the package manager and script runner; lockfile is `bun.lock`.
- TypeScript `strict` is on; do not weaken `tsconfig.json`.
- Obsidian desktop only; `manifest.json` has `"isDesktopOnly": true`.
- The plugin must **never** modify a vault file. No `vault.modify/process/append/create/delete`, no `processFrontMatter`, no editor write APIs.
- Sync is explicit only. Do not add file-save auto-sync or debounced sync.
- AnkiConnect API v1 only: `POST {endpoint}`, JSON-RPC 2.0, named params, `apiMajor === 1`.
- Anki entity IDs are decimal strings; never convert them to JS numbers.
- One `anki` fenced block = one card = one Svelte element.
- No author-supplied IDs. Internal IDs are generated and persisted only in plugin state.
- Media/audio/PDF upload is out of scope; report unsupported embedded media instead of dropping it silently.
- Anki-side edits are ignored; Obsidian is the source of truth.
- Removing a block marks the card orphaned; it never deletes an Anki note automatically.
- Default concurrency is 4; maximum 8.
- Every task ends with a commit.

## Review Focus

These are the input classes most likely to break the product. Each has a test in its owning task.

1. **Braces inside math, code, and native cloze.** `$\frac{1}{2}$`, `` `{x}` ``, and `{{c1::...}}` must not be turned into shorthand clozes. Owning task: 2.
2. **Card identity after reorder, insertion, rename, or external file move.** A card must update its own note, never a neighbor's. Owning task: 5.
3. **A validation error in one block must not mark any card in that file orphaned.** A typo must never make an Anki note eligible for cleanup. Owning task: 5.
4. **Unknown write outcome.** A timed-out create must not be retried automatically; it becomes `needsReview`. Owning task: 8.
5. **Unsaved editor buffers.** The widget and sync must see the same content, and the plugin must never save the note. Owning task: 3 (provider) and 10 (wiring).

---

## Task 1: Foundation, manifest, and read-only guard

**Files:**
- Modify: `package.json`
- Modify: `esbuild.config.mjs`
- Modify: `tsconfig.json`
- Modify: `eslint.config.mts`
- Modify: `manifest.json`
- Modify: `versions.json`
- Replace: `src/main.ts`
- Create: `scripts/check-read-only.ts`
- Create: `tests/read-only.test.ts`

**Interfaces:**
- Produces: `findForbiddenVaultWrites(files: SourceFile[]): Finding[]`
- Produces: `SourceFile { path: string; text: string }`, `Finding { path: string; line: number; rule: string }`
- Produces: `bun run check:read-only`, `bun run test`

- [ ] **Step 1: Write the failing test**

```ts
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
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `bun test tests/read-only.test.ts`
Expected: FAIL because `scripts/check-read-only.ts` does not exist.

- [ ] **Step 3: Implement the foundation**

- `scripts/check-read-only.ts` exports `findForbiddenVaultWrites`. Detect at least these rule names: `vault.modify`, `vault.process`, `vault.append`, `vault.create`, `vault.delete`, `processFrontMatter`, `editor.replaceSelection`, `editor.replaceRange`, `editor.setValue`. Skip comments? No; false positives are acceptable, but do not match `vault.cachedRead`.
- The file's CLI tail runs only when `import.meta.main`, recursively reads `src/**/*.{ts,svelte}`, prints findings as `path:line: rule`, and exits with code 1 if any exist.
- `package.json` scripts: `dev`, `build`, `test` (`bun test`), `lint`, `check:read-only`, `bump` as already defined. Do not add Svelte dependencies yet.
- `esbuild.config.mjs` keeps the existing external list and CJS output.
- `tsconfig.json` includes `src/**/*.ts` and `version-bump.ts`; tests are excluded from `tsc` but run under Bun.
- `eslint.config.mts` ignores `tests`, `scripts`, `docs`, `bun.lock`, `main.js`, and generated files.
- `manifest.json`: id `obsidian-to-anki`, name `Obsidian to Anki`, version `0.1.0`, minAppVersion `1.5.0`, description "Inline flashcards that sync to Anki through AnkiConnect API v1.", `isDesktopOnly: true`.
- `versions.json`: `{ "0.1.0": "1.5.0" }`.
- `src/main.ts`: export `ObsidianToAnkiPlugin extends Plugin` with empty `onload`/`onunload`. Remove every sample command, modal, interval, and DOM listener.

- [ ] **Step 4: Run the checks**

Run: `bun test tests/read-only.test.ts && bun run build && bun run check:read-only`
Expected: tests pass, `main.js` is produced, read-only check exits 0.

- [ ] **Step 5: Commit**

```bash
git add package.json esbuild.config.mjs tsconfig.json eslint.config.mts manifest.json versions.json src/main.ts scripts/check-read-only.ts tests/read-only.test.ts
git commit -m "chore: scaffold Obsidian to Anki plugin and read-only guard"
```

---

## Task 2: Cloze shorthand compiler

**Files:**
- Create: `src/parser/cloze.ts`
- Create: `tests/parser/cloze.test.ts`

**Interfaces:**
- Produces: `compileCloze(source: string): ClozeCompilation`
- Produces: `ClozeCompilation { text: string; groups: number[]; issues: string[] }`

- [ ] **Step 1: Write the failing tests**

```ts
import { describe, expect, test } from 'bun:test';
import { compileCloze } from '../../src/parser/cloze';

describe('compileCloze', () => {
	test('auto-numbers shorthand in order', () => {
		expect(compileCloze('The capital is {Canberra}.')).toEqual({
			text: 'The capital is {{c1::Canberra}}.',
			groups: [1],
			issues: [],
		});
		expect(compileCloze('{Canberra} was founded in {1913}.')).toEqual({
			text: '{{c1::Canberra}} was founded in {{c2::1913}}.',
			groups: [1, 2],
			issues: [],
		});
	});

	test('supports hints and explicit groups', () => {
		expect(compileCloze('{Canberra|city}')).toEqual({
			text: '{{c1::Canberra::city}}',
			groups: [1],
			issues: [],
		});
		expect(compileCloze('{2:Paris}')).toEqual({
			text: '{{c2::Paris}}',
			groups: [2],
			issues: [],
		});
	});

	test('reserves explicit groups before auto-numbering', () => {
		expect(compileCloze('{2:Paris} {Canberra} {1913}')).toEqual({
			text: '{{c2::Paris}} {{c1::Canberra}} {{c3::1913}}',
			groups: [2, 1, 3],
			issues: [],
		});
	});

	test('compiles repeated explicit groups to the same card', () => {
		expect(compileCloze('{1:capital} and {1:Canberra}')).toEqual({
			text: '{{c1::capital}} and {{c1::Canberra}}',
			groups: [1, 1],
			issues: [],
		});
	});

	test('passes native Anki clozes through', () => {
		expect(compileCloze('{{c1::Canberra::city}}')).toEqual({
			text: '{{c1::Canberra::city}}',
			groups: [1],
			issues: [],
		});
	});

	test('protects math and code regions', () => {
		const source = 'Math $x^{2}$ and `{code}` and {Canberra}.';
		expect(compileCloze(source)).toEqual({
			text: 'Math $x^{2}$ and `{code}` and {{c1::Canberra}}.',
			groups: [1],
			issues: [],
		});
	});

	test('honors escaped braces and pipes', () => {
		expect(compileCloze('\\{literal\\} {Canberra\\|city}')).toEqual({
			text: '{literal} {{c1::Canberra|city}}',
			groups: [1],
			issues: [],
		});
	});

	test('rejects nested and unbalanced shorthand', () => {
		expect(compileCloze('{outer {inner}}').issues.length).toBe(1);
		expect(compileCloze('{unclosed').issues.length).toBe(1);
	});
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `bun test tests/parser/cloze.test.ts`
Expected: FAIL because the module is missing.

- [ ] **Step 3: Implement the compiler**

Scan left to right while tracking protected ranges: `$...$`, `$$...$$`, `\(...\)`, `\[...\]`, inline backtick code, and fenced code. Copy native `{{cN::...}}` sequences unchanged. Collect explicit group numbers in a first pass; then assign auto groups from the lowest positive integer not reserved or used. Compile each shorthand to `{{cN::answer}}` or `{{cN::answer::hint}}`. Return one issue per malformed marker; never throw.

- [ ] **Step 4: Run the tests to verify they pass**

Run: `bun test tests/parser/cloze.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/parser/cloze.ts tests/parser/cloze.test.ts
git commit -m "feat: compile single-brace cloze shorthand to Anki syntax"
```

---

## Task 3: Domain types, settings, state, hash, and source provider

**Files:**
- Create: `src/types.ts`
- Create: `src/settings.ts`
- Create: `src/sync/hash.ts`
- Create: `src/sync/state.ts`
- Create: `src/obsidian/source.ts`
- Create: `tests/helpers.ts`
- Create: `tests/settings.test.ts`
- Create: `tests/hash.test.ts`
- Create: `tests/state.test.ts`
- Create: `tests/source.test.ts`

**Interfaces:**
- Produces: the `ParsedCard`, `CardDraft`, `CardEntry`, `FileEntry`, `PersistedState`, `CachedNoteType`, and `CachedDeck` types from spec §8.3, plus `ParsedCard extends CardDraft { hash: string; fieldHashes: Record<string, string> }` and `CardStatus = CardEntry['status']`.
- Produces: `PluginSettings`, `DEFAULT_SETTINGS`, `normalizeSettings(raw: unknown): PluginSettings`
- Produces: `CardHashes { hash: string; fieldHashes: Record<string, string> }`
- Produces: `hashCard(card: CardDraft): Promise<CardHashes>`
- Produces: `createEmptyState(): PersistedState`, `normalizeState(raw: unknown): PersistedState`
- Produces: `createSourceProvider(deps): SourceProvider`
- Produces test helpers `card(front, hash?, overrides?)` and `entry(id, noteId, hash, overrides?)` in `tests/helpers.ts`

- [ ] **Step 1: Write the failing tests**

```ts
// tests/settings.test.ts
import { expect, test } from 'bun:test';
import { DEFAULT_SETTINGS, normalizeSettings } from '../src/settings';

test('settings defaults and clamping', () => {
	expect(normalizeSettings({})).toEqual(DEFAULT_SETTINGS);
	expect(normalizeSettings({ concurrency: 99 }).concurrency).toBe(8);
	expect(normalizeSettings({ endpoint: '' }).endpoint).toBe(DEFAULT_SETTINGS.endpoint);
});
```

```ts
// tests/hash.test.ts
import { expect, test } from 'bun:test';
import { hashCard } from '../src/sync/hash';

const base = {
	model: 'Basic',
	deck: 'Default',
	tags: ['b', 'a'],
	fields: { Back: 'cat', Front: '猫' },
};

test('hash ignores object and tag order', async () => {
	expect(await hashCard({ ...base, tags: ['a', 'b'], fields: { Front: '猫', Back: 'cat' } })).toEqual(
		await hashCard(base),
	);
});

test('hash changes when a field changes', async () => {
	expect(await hashCard({ ...base, fields: { ...base.fields, Back: 'dog' } })).not.toEqual(
		await hashCard(base),
	);
});
```

```ts
// tests/state.test.ts
import { expect, test } from 'bun:test';
import { createEmptyState, normalizeState } from '../src/sync/state';

test('creates versioned empty state', () => {
	expect(createEmptyState()).toMatchObject({ version: 1, files: {}, cards: {} });
});

test('normalizes corrupt state instead of throwing', () => {
	expect(normalizeState(null)).toEqual(createEmptyState());
	expect(normalizeState({ version: 1, files: 'bad', cards: [] })).toEqual(createEmptyState());
});
```

```ts
// tests/source.test.ts
import { expect, test } from 'bun:test';
import { createSourceProvider } from '../src/obsidian/source';

test('uses the active buffer for the active file and disk elsewhere', async () => {
	const provider = createSourceProvider({
		getActive: () => ({ path: 'A.md', text: 'live' }),
		readDisk: async (path) => `disk:${path}`,
	});
	expect(await provider.read('A.md')).toBe('live');
	expect(await provider.read('B.md')).toBe('disk:B.md');
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `bun test tests/settings.test.ts tests/hash.test.ts tests/state.test.ts tests/source.test.ts`
Expected: FAIL because the modules are missing.

- [ ] **Step 3: Implement the modules**

- `src/types.ts`: copy the state interfaces from spec §8.3. Add:
  ```ts
  export interface CardDraft {
  	file: string;
  	lineStart: number;
  	lineEnd: number;
  	model: string;
  	deck: string;
  	tags: string[];
  	kind: 'normal' | 'cloze';
  	fieldNames: string[];
  	rawFields: Record<string, string>;
  	fields: Record<string, string>;
  	preview: string;
  }
  export interface ParsedCard extends CardDraft {
  	hash: string;
  	fieldHashes: Record<string, string>;
  }
  export type CardStatus = CardEntry['status'];
  ```
- `tests/helpers.ts`:
  ```ts
  import type { CardEntry, ParsedCard } from '../src/types';
  export function card(front: string, hash = `h-${front}`, overrides: Partial<ParsedCard> = {}): ParsedCard {
  	return {
  		file: 'A.md', lineStart: 1, lineEnd: 5, model: 'Basic', deck: 'Default', tags: [],
  		kind: 'normal', fieldNames: ['Front', 'Back'],
  		rawFields: { Front: front, Back: 'back' }, fields: { Front: front, Back: 'back' },
  		preview: front, hash, fieldHashes: { Front: `f-${front}`, Back: 'f-back' }, ...overrides,
  	};
  }
  export function entry(id: string, noteId: string | null, hash: string, overrides: Partial<CardEntry> = {}): CardEntry {
  	return {
  		id, file: 'A.md', noteId, cardIds: [], model: 'Basic', deck: 'Default', tags: [],
  		hash, syncedHash: noteId ? hash : null, syncedFieldHashes: {}, syncedTags: [],
  		status: noteId ? 'synced' : 'new', error: null, errorKind: null, lastSyncedAt: null,
  		preview: '', ...overrides,
  	};
  }
  ```
- `src/settings.ts`: defaults from spec §11.1. Endpoint default `http://127.0.0.1:8765/api/v1`; concurrency clamped 1–8; booleans default as specced. Keep `configRevision` on settings.
- `src/sync/hash.ts`: SHA-256 of canonical JSON `{ model, deck, tags: sorted, fields: sorted }` plus a per-field SHA-256 map. Return `{ hash, fieldHashes }`. Normalize `\r\n` to `\n`.
- `src/sync/state.ts`: `createEmptyState` and `normalizeState`; reject arrays/strings; preserve only known keys; fill defaults for `noteTypes`, `decks`, `metadataUpdatedAt`.
- `src/obsidian/source.ts`: no runtime `obsidian` import; define the dependency interface and return the active buffer for the active path, otherwise `readDisk`.

- [ ] **Step 4: Run the tests to verify they pass**

Run: `bun test tests/settings.test.ts tests/hash.test.ts tests/state.test.ts tests/source.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/types.ts src/settings.ts src/sync/hash.ts src/sync/state.ts src/obsidian/source.ts tests/helpers.ts tests/settings.test.ts tests/hash.test.ts tests/state.test.ts tests/source.test.ts
git commit -m "feat: add domain types, settings, state, hash, and source provider"
```

---

## Task 4: Note parser and validation

**Files:**
- Create: `src/parser/parse-note.ts`
- Create: `src/parser/validate.ts`
- Create: `tests/parser/parse-note.test.ts`
- Modify: `package.json` (add `yaml` as a dev dependency for tests)

**Interfaces:**
- Produces: `NoteTypeInfo { name: string; kind: 'normal' | 'cloze'; fields: string[]; clozeField: string | null }`
- Produces: `CardDefaults { deck: string; model: string; tags: string[] }`
- Produces: `ParseContext { sourcePath: string; defaults: CardDefaults; noteTypes: Map<string, NoteTypeInfo>; parseYaml(text: string): unknown }`
- Produces: `ParseIssue { file: string; line: number; message: string }`
- Produces: `ParsedFile { cards: ParsedCard[]; issues: ParseIssue[]; fullyValid: boolean }`
- Produces: `parseNoteFile(text: string, ctx: ParseContext): Promise<ParsedFile>`
- Consumes: `compileCloze`, `hashCard`

- [ ] **Step 1: Write the failing tests**

```ts
import { describe, expect, test } from 'bun:test';
import { parse as parseYaml } from 'yaml';
import { parseNoteFile } from '../../src/parser/parse-note';
import type { NoteTypeInfo } from '../../src/parser/validate';

const noteTypes = new Map<string, NoteTypeInfo>([
	['Basic', { name: 'Basic', kind: 'normal', fields: ['Front', 'Back'], clozeField: null }],
	['Cloze', { name: 'Cloze', kind: 'cloze', fields: ['Text', 'Back Extra'], clozeField: 'Text' }],
]);

const ctx = {
	sourcePath: 'Notes/Cards.md',
	defaults: { deck: 'Default', model: 'Basic', tags: [] },
	noteTypes,
	parseYaml,
};

describe('parseNoteFile', () => {
	test('parses a basic block with defaults and line numbers', async () => {
		const text = '# Notes\n\n```anki\nFront: 猫\nBack: cat\n```\n';
		const result = await parseNoteFile(text, ctx);
		expect(result.issues).toEqual([]);
		expect(result.cards).toHaveLength(1);
		expect(result.cards[0]).toMatchObject({
			model: 'Basic',
			deck: 'Default',
			kind: 'normal',
			fields: { Front: '猫', Back: 'cat' },
			lineStart: 3,
		});
	});

	test('applies frontmatter defaults and per-block overrides', async () => {
		const text = [
			'---',
			'anki:',
			'  deck: Languages',
			'  model: Basic',
			'  tags: [jp]',
			'---',
			'```anki',
			'tags: [verbs]',
			'Front: 食べる',
			'Back: eat',
			'```',
		].join('\n');
		const result = await parseNoteFile(text, { ...ctx, defaults: { deck: 'Default', model: 'Basic', tags: [] } });
		expect(result.cards[0]).toMatchObject({ deck: 'Languages', tags: ['jp', 'verbs'] });
	});

	test('compiles cloze shorthand and defaults omitted fields to empty', async () => {
		const text = '```anki\nmodel: Cloze\nText: The capital is {Canberra}.\n```';
		const result = await parseNoteFile(text, ctx);
		expect(result.issues).toEqual([]);
		expect(result.cards[0]).toMatchObject({
			kind: 'cloze',
			fields: { Text: 'The capital is {{c1::Canberra}}.', 'Back Extra': '' },
			rawFields: { Text: 'The capital is {Canberra}.' },
		});
	});

	test('reports a missing model and unknown fields without creating a card', async () => {
		const missing = await parseNoteFile('```anki\nmodel: Nope\nFront: x\n```', ctx);
		expect(missing.cards).toHaveLength(0);
		expect(missing.fullyValid).toBe(false);

		const unknown = await parseNoteFile('```anki\nFront: x\nBack: y\nNope: z\n```', ctx);
		expect(unknown.cards).toHaveLength(0);
		expect(unknown.issues[0]?.message).toContain('Nope');
	});

	test('reports invalid YAML and never throws', async () => {
		const result = await parseNoteFile('```anki\nFront: [\n```', ctx);
		expect(result.cards).toHaveLength(0);
		expect(result.issues).toHaveLength(1);
		expect(result.fullyValid).toBe(false);
	});
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `bun test tests/parser/parse-note.test.ts`
Expected: FAIL because the modules are missing.

- [ ] **Step 3: Implement the parser**

- `validate.ts`: `NoteTypeInfo`, field resolution, cloze field resolution (from the supplied note type; the parser receives the already-derived `clozeField`), tag normalization (`#` stripped, spaces rejected, dedupe), all model fields materialized with `''` defaults, scalar-only values.
- `parse-note.ts`: parse leading frontmatter with `ctx.parseYaml`, merge `anki` defaults over `ctx.defaults`, scan fenced code blocks whose info string is `anki`, parse each body, apply block overrides, compile the cloze field, validate, then set `hash` and `fieldHashes` from `await hashCard(draft)`; return cards/issues. `fullyValid` is true only when `issues.length === 0`.
- `preview` is the first field value normalized to one line, truncated to 160 chars.
- Add `yaml` to devDependencies with `bun add -d yaml`; production code uses `ctx.parseYaml`, so the bundle does not need it.

- [ ] **Step 4: Run the tests to verify they pass**

Run: `bun test tests/parser/parse-note.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add package.json bun.lock src/parser/parse-note.ts src/parser/validate.ts tests/parser/parse-note.test.ts
git commit -m "feat: parse anki blocks and validate note fields"
```

---

## Task 5: Matcher and card resolution

**Files:**
- Create: `src/sync/matcher.ts`
- Create: `src/sync/resolution.ts`
- Create: `tests/matcher.test.ts`
- Create: `tests/resolution.test.ts`

**Interfaces:**
- Produces: `matchFile(input: MatchFileInput): MatchFileResult`
- Produces: `matchVault(input: MatchVaultInput): MatchVaultResult`
- Produces: `resolveCard(input: ResolveInput): ResolvedCard`
- Produces: `Assignment { card: ParsedCard; cardId: string; confidence: 'exact' | 'inferred' }`
- Produces: `NewAssignment { card: ParsedCard; cardId: string }`
- Produces: `Ambiguity { file: string; lineStart: number; reason: string }`
- Produces: `MatchFileResult { assignments; newCards; orphanedIds; ambiguous; nextFile }`
- Produces: `MatchVaultResult { files: Record<string, MatchFileResult>; transfers: Transfer[]; orphanedIds: string[]; ambiguous: Ambiguity[] }`
- Produces: `Transfer { cardId: string; fromFile: string; toFile: string }`
- `MatchFileInput { file: string; cards: ParsedCard[]; previous?: FileEntry; cardsById: Record<string, CardEntry>; fullyValid: boolean; generateId(): string }`
- `MatchVaultInput { files: Array<{ file: string; cards: ParsedCard[]; fullyValid: boolean }>; state: PersistedState; generateId(): string }`
- `ResolveInput { file: string; lineStart: number; cards: ParsedCard[]; state: PersistedState; generateId(): string }`
- `ResolvedCard { card: ParsedCard | null; cardId: string | null; confidence: 'exact' | 'inferred' | 'none' }`

- [ ] **Step 1: Write the failing tests**

```ts
import { expect, test } from 'bun:test';
import { matchFile, matchVault } from '../src/sync/matcher';
import { createEmptyState } from '../src/sync/state';
import { card, entry } from './helpers';

test('an inserted card keeps the existing cards on their notes', () => {
	const state = createEmptyState();
	state.cards = {
		a: entry('a', 'note-a', 'h-a'),
		b: entry('b', 'note-b', 'h-b'),
	};
	state.files['A.md'] = { path: 'A.md', mtime: 1, size: 1, order: ['a', 'b'], hashes: ['h-a', 'h-b'] };

	const result = matchFile({
		file: 'A.md',
		cards: [
			card('new', 'h-new', { lineStart: 1 }),
			card('A', 'h-a', { lineStart: 6 }),
			card('B', 'h-b', { lineStart: 11 }),
		],
		previous: state.files['A.md'],
		cardsById: state.cards,
		fullyValid: true,
		generateId: () => 'new-id',
	});
	expect(result.assignments.map((a) => [a.card.fields.Front, a.cardId])).toEqual([
		['A', 'a'],
		['B', 'b'],
	]);
	expect(result.newCards[0]?.cardId).toBe('new-id');
	expect(result.newCards[0]?.card.fields.Front).toBe('new');
});

test('a validation error in the file suppresses orphan marking', () => {
	const state = createEmptyState();
	state.cards = { a: entry('a', 'note-a', 'h-a') };
	state.files['A.md'] = { path: 'A.md', mtime: 1, size: 1, order: ['a'], hashes: ['h-a'] };
	const result = matchFile({
		file: 'A.md',
		cards: [],
		previous: state.files['A.md'],
		cardsById: state.cards,
		fullyValid: false,
		generateId: () => 'x',
	});
	expect(result.orphanedIds).toEqual([]);
});

test('missing files are reconciled before orphaning', () => {
	const state = createEmptyState();
	state.cards = { a: entry('a', 'note-a', 'h-a', { file: 'Old.md' }) };
	state.files['Old.md'] = { path: 'Old.md', mtime: 1, size: 1, order: ['a'], hashes: ['h-a'] };
	const result = matchVault({
		files: [
			{ file: 'New.md', cards: [card('A', 'h-a', { file: 'New.md', lineStart: 1 })], fullyValid: true },
		],
		state,
		generateId: () => 'x',
	});
	expect(result.transfers).toEqual([{ cardId: 'a', fromFile: 'Old.md', toFile: 'New.md' }]);
	expect(result.orphanedIds).toEqual([]);
});
```

Add a `resolution.test.ts` with this test:

```ts
import { expect, test } from 'bun:test';
import { resolveCard } from '../src/sync/resolution';
import { createEmptyState } from '../src/sync/state';
import { card, entry } from './helpers';

test('resolves a block by line after an insertion', () => {
	const state = createEmptyState();
	state.cards = { a: entry('a', 'note-a', 'h-a') };
	state.files['A.md'] = { path: 'A.md', mtime: 1, size: 1, order: ['a'], hashes: ['h-a'] };
	const result = resolveCard({
		file: 'A.md',
		lineStart: 6,
		cards: [card('new', 'h-new', { lineStart: 1 }), card('A', 'h-a', { lineStart: 6 })],
		state,
		generateId: () => 'x',
	});
	expect(result.cardId).toBe('a');
	expect(result.confidence).toBe('exact');
});

test('returns none for an unmatched block', () => {
	const state = createEmptyState();
	const result = resolveCard({
		file: 'A.md',
		lineStart: 99,
		cards: [card('A', 'h-a', { lineStart: 6 })],
		state,
		generateId: () => 'x',
	});
	expect(result.confidence).toBe('none');
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `bun test tests/matcher.test.ts tests/resolution.test.ts`
Expected: FAIL because the modules are missing.

- [ ] **Step 3: Implement the matcher**

Implement spec §8.5 and §8.5.1:

- `matchFile`: exact-hash matching first (same relative position preferred), then LCS anchors, then gap pairing by position and preview similarity; unmatched new cards get generated IDs; orphan IDs only when `fullyValid`.
- `matchVault`: run `matchFile` for each current file, mark missing paths as candidates, then transfer unique hash matches from missing files before finalizing orphans. Never steal a card still present in a live file.
- `resolveCard`: re-run `matchFile` for the file from state; return the card whose `lineStart` matches (or whose hash matches uniquely) and confidence `exact`/`inferred`; return `none` when the target block cannot be safely identified.
- Store `nextFile.order` and `nextFile.hashes` from the parsed cards in document order.
- `generateId` is injected for tests; production uses `crypto.randomUUID()`.

- [ ] **Step 4: Run the tests to verify they pass**

Run: `bun test tests/matcher.test.ts tests/resolution.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/sync/matcher.ts src/sync/resolution.ts tests/matcher.test.ts tests/resolution.test.ts
git commit -m "feat: match cards to notes without author-supplied IDs"
```

---

## Task 6: AnkiConnect v1 client

**Files:**
- Create: `src/anki/types.ts`
- Create: `src/anki/errors.ts`
- Create: `src/anki/client.ts`
- Create: `tests/anki-client.test.ts`

**Interfaces:**
- Produces: `AnkiTransport { send(request: TransportRequest): Promise<TransportResponse> }`
- Produces: `AnkiClient` with `describe`, `connect`, `listDecks`, `createDeck`, `listNoteTypes`, `getNoteType`, `createNotes`, `updateNote`, `getNote`, `moveCards`, `deleteNotes`, `openBrowser`, `getOperation`, `cancelOperation`
- Produces: `AnkiConnectError extends Error` with `code: number | null`, `type: string | null`, `retryable: boolean`, and constructor `(message: string, options?: { code?: number | null; type?: string | null; retryable?: boolean })`

- [ ] **Step 1: Write the failing tests**

```ts
import { expect, test } from 'bun:test';
import { AnkiClient } from '../src/anki/client';
import type { AnkiTransport, TransportRequest } from '../src/anki/types';

function fakeTransport(replies: unknown[]): AnkiTransport & { requests: TransportRequest[] } {
	const requests: TransportRequest[] = [];
	return {
		requests,
		async send(request) {
			requests.push(request);
			return { status: 200, body: JSON.stringify(replies.shift()) };
		},
	};
}

test('sends a JSON-RPC 2.0 envelope with named params', async () => {
	const transport = fakeTransport([{ jsonrpc: '2.0', id: 1, result: { apiMajor: 1, ankiVersion: '25.1', methods: [], limits: {} } }]);
	const client = new AnkiClient({ endpoint: 'http://127.0.0.1:8765/api/v1', apiKey: 'secret', transport });
	await client.describe();
	const body = JSON.parse(transport.requests[0]!.body);
	expect(body).toMatchObject({ jsonrpc: '2.0', id: 1, method: 'api.describe', params: {} });
	expect(transport.requests[0]!.headers.Authorization).toBe('Bearer secret');
});

test('rejects a non-v1 API major', async () => {
	const transport = fakeTransport([{ jsonrpc: '2.0', id: 1, result: { apiMajor: 2, ankiVersion: 'x', methods: [], limits: {} } }]);
	const client = new AnkiClient({ endpoint: 'http://x/api/v1', apiKey: null, transport });
	await expect(client.describe()).rejects.toThrow('API v1');
});
```

Add tests for: structured error mapping by `error.data.type`, stale-session retry, write timeout becoming `unknownOutcome`, operation polling, and createMany envelope.

- [ ] **Step 2: Run the tests to verify they fail**

Run: `bun test tests/anki-client.test.ts`
Expected: FAIL because the client is missing.

- [ ] **Step 3: Implement the client**

- `types.ts`: request/response, API description, collection, deck, note type, note, note input, creation item, operation, error types.
- `errors.ts`: `AnkiConnectError` and mapping from JSON-RPC errors; include `retryable`.
- `client.ts`: increment request IDs; `call<T>(method, params)`; validate response ID; parse HTTP failures (401/403/405/413); map errors; require `apiMajor === 1` in `describe`; cache session from `connect`; pass `session` to collection methods; retry reads and pre-execution write failures with injected `sleep`; convert post-send timeouts on writes to `AnkiConnectError` with `type: 'unknownOutcome'`.
- `createNotes` calls `notes.createMany` with `{ notes, atomic: false, session }`; each note includes `duplicates: { allow: true }`.
- `updateNote` calls `notes.update`; `moveCards` calls `cards.move`; `deleteNotes` calls `notes.delete`.
- `openBrowser` calls `browser.open` and returns the operation handle.
- No `obsidian` runtime import; transport is injected.

- [ ] **Step 4: Run the tests to verify they pass**

Run: `bun test tests/anki-client.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/anki/types.ts src/anki/errors.ts src/anki/client.ts tests/anki-client.test.ts
git commit -m "feat: add AnkiConnect v1 JSON-RPC client"
```

---

## Task 7: Field diff and sync planner

**Files:**
- Create: `src/sync/diff.ts`
- Create: `src/sync/plan.ts`
- Create: `tests/plan.test.ts`

**Interfaces:**
- Produces: `diffFields(card: ParsedCard, entry: CardEntry): FieldDiff`
- Produces: `FieldDiff { changed: Record<string, string>; changedNames: string[]; removedNames: string[] }`
- Produces: `PlannedCreate { card: ParsedCard; cardId: string }`
- Produces: `PlannedUpdate { card: ParsedCard; cardId: string; entry: CardEntry; fieldDiff: FieldDiff; tagsChanged: boolean; deckChanged: boolean }`
- Produces: `SyncPlan { creates: PlannedCreate[]; updates: PlannedUpdate[]; skipped: number; needsReview: string[]; modelErrors: Array<{ cardId: string; reason: string }>; orphanedIds: string[]; ambiguous: Ambiguity[] }`
- Produces: `planSync(input: PlanInput): SyncPlan`, where `PlanInput { assignments: Assignment[]; newCards: NewAssignment[]; cardsById: Record<string, CardEntry>; orphanedIds: string[]; ambiguous: Ambiguity[] }`

- [ ] **Step 1: Write the failing tests**

```ts
import { expect, test } from 'bun:test';
import { planSync } from '../src/sync/plan';
import { card, entry } from './helpers';

test('plans a create for a new card and a skip for an unchanged one', () => {
	const plan = planSync({
		assignments: [{ card: card('A', 'h-a'), cardId: 'a', confidence: 'exact' }],
		newCards: [{ card: card('B', 'h-b'), cardId: 'b' }],
		cardsById: {
			a: entry('a', 'note-a', 'h-a', {
				syncedFieldHashes: { Front: 'f-A', Back: 'f-back' },
			}),
		},
		orphanedIds: [],
		ambiguous: [],
	});
	expect(plan.updates).toEqual([]);
	expect(plan.skipped).toBe(1);
	expect(plan.creates.map((c) => c.cardId)).toEqual(['b']);
});

test('plans only changed fields and changed tags', () => {
	const current = card('A', 'h-a2', {
		fields: { Front: 'A', Back: 'new' },
		fieldHashes: { Front: 'f-A', Back: 'f-new' },
		tags: ['jp'],
	});
	const previous = entry('a', 'note-a', 'h-a', {
		syncedHash: 'h-a',
		syncedFieldHashes: { Front: 'f-A', Back: 'f-old' },
		syncedTags: [],
	});
	const plan = planSync({
		assignments: [{ card: current, cardId: 'a', confidence: 'exact' }],
		newCards: [],
		cardsById: { a: previous },
		orphanedIds: [],
		ambiguous: [],
	});
	expect(plan.updates[0]?.fieldDiff.changed).toEqual({ Back: 'new' });
	expect(plan.updates[0]?.tagsChanged).toBe(true);
});
```

Add tests for: deck change, model change producing `modelErrors`, `needsReview` skipped, and orphan IDs passed through.

- [ ] **Step 2: Run the tests to verify they fail**

Run: `bun test tests/plan.test.ts`
Expected: FAIL because the modules are missing.

- [ ] **Step 3: Implement the planner**

- `diff.ts`: compare each current `card.fieldHashes[field]` with `entry.syncedFieldHashes[field]`; `changed` contains current values for differing fields; model fields present with `''` are included normally.
- `plan.ts`: for each matched assignment, skip if `entry.noteId` and `card.hash === entry.syncedHash`; error if `card.model !== entry.model`; add update otherwise. New cards become creates. `needsReview` entries are not planned. Orphans and ambiguities pass through.
- `generateId` is not used here; matcher already assigned new IDs.

- [ ] **Step 4: Run the tests to verify they pass**

Run: `bun test tests/plan.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/sync/diff.ts src/sync/plan.ts tests/plan.test.ts
git commit -m "feat: plan minimal Anki creates and updates"
```

---

## Task 8: Sync executor with bounded parallelism

**Files:**
- Create: `src/utils/pool.ts`
- Create: `src/sync/engine.ts`
- Create: `tests/engine.test.ts`

**Interfaces:**
- Produces: `runPool<T, R>(items: T[], concurrency: number, worker: (item: T) => Promise<R>): Promise<R[]>`
- Produces: `SyncAnki { ensureSession(); ensureDecks(names, createMissing); createNotes(notes); updateNote(id, patch); moveCards(ids, deck); deleteNotes(ids); }`
- Produces: `SyncRuntime { client: SyncAnki; state: PersistedState; save(): Promise<void>; now(): number; concurrency: number; progress(event: SyncProgress): void }`
- Produces: `executePlan(plan: SyncPlan, runtime: SyncRuntime): Promise<SyncResult>`
- Produces: `SyncResult { created; updated; skipped; failed; needsReview; orphaned; errors: SyncError[] }`
- Produces: `SyncError { cardId: string | null; message: string }`

- [ ] **Step 1: Write the failing tests**

```ts
import { expect, test } from 'bun:test';
import { AnkiConnectError } from '../src/anki/errors';
import { createEmptyState } from '../src/sync/state';
import type { PersistedState } from '../src/types';
import { executePlan, type SyncAnki, type SyncRuntime } from '../src/sync/engine';
import type { SyncPlan } from '../src/sync/plan';
import { card, entry } from './helpers';

function runtime(client: SyncAnki, state: PersistedState): SyncRuntime {
	return { client, state, save: async () => {}, now: () => 0, concurrency: 2, progress: () => {} };
}

function planWithCreates(state: PersistedState, count: number): SyncPlan {
	const creates = Array.from({ length: count }, (_, index) => {
		const id = `id-${index}`;
		const value = card(`C${index}`, `h-C${index}`);
		state.cards[id] = entry(id, null, value.hash, { status: 'new' });
		return { card: value, cardId: id };
	});
	return { creates, updates: [], skipped: 0, needsReview: [], modelErrors: [], orphanedIds: [], ambiguous: [] };
}

function fakeSyncAnki(overrides: Partial<SyncAnki>): SyncAnki {
	return {
		ensureSession: async () => {},
		ensureDecks: async () => {},
		createNotes: async () => [],
		updateNote: async () => ({ id: 'note', noteType: { id: '1', name: 'Basic' }, fields: {}, tags: [], cardIds: [], modifiedAt: '' }),
		moveCards: async () => {},
		deleteNotes: async () => {},
		...overrides,
	};
}

test('creates notes in batches and stores returned note IDs', async () => {
	const state = createEmptyState();
	const client = fakeSyncAnki({
		createNotes: async (notes) => notes.map((_, index) => ({ index, result: { noteId: `note-${index}`, cardIds: [`card-${index}`] } })),
	});
	const plan = planWithCreates(state, 3);
	const result = await executePlan(plan, runtime(client, state));
	expect(result.created).toBe(3);
	expect(state.cards[plan.creates[0]!.cardId]?.noteId).toBe('note-0');
});

test('a timed-out write becomes needsReview and is not retried', async () => {
	const state = createEmptyState();
	const client = fakeSyncAnki({
		createNotes: async () => {
			throw new AnkiConnectError('unknown outcome', { type: 'unknownOutcome' });
		},
	});
	const plan = planWithCreates(state, 1);
	const result = await executePlan(plan, runtime(client, state));
	expect(result.needsReview).toBe(1);
	expect(state.cards[plan.creates[0]!.cardId]?.status).toBe('needsReview');
});
```

Add tests for: field-only update, tag update, deck move, editorConflict marking only one card failed, concurrency never exceeding 2, and state save called after each success batch.

- [ ] **Step 2: Run the tests to verify they fail**

Run: `bun test tests/engine.test.ts`
Expected: FAIL because the modules are missing.

- [ ] **Step 3: Implement the executor**

- `pool.ts`: generic worker pool preserving input order.
- `engine.ts`: ensure session/decks; for every `plan.creates` item, create its `CardEntry` in state when absent; group creates by model+deck and send batches of 50; map per-item results to local card IDs; persist after each successful batch; run updates through the pool; compute field/tag patches; move cards when the deck changed; map errors to `error`/`needsReview`; never retry unknown-outcome writes; emit progress events.
- Provide `createSyncAnki(client: AnkiClient, settings: PluginSettings): SyncAnki` adapter in the same file or `src/sync/sync-anki.ts` (if split, export it from engine.ts).
- No real timers in tests; use fake client and synchronous state.

- [ ] **Step 4: Run the tests to verify they pass**

Run: `bun test tests/engine.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/utils/pool.ts src/sync/engine.ts tests/engine.test.ts
git commit -m "feat: execute sync plans with batching and bounded concurrency"
```

---

## Task 9: Svelte build and inline card widget

**Files:**
- Modify: `package.json`
- Modify: `esbuild.config.mjs`
- Modify: `tsconfig.json`
- Modify: `eslint.config.mts`
- Create: `src/svelte.d.ts`
- Create: `src/ui/cloze-display.ts`
- Create: `src/ui/CardWidget.svelte`
- Create: `src/ui/CardWidgetChild.ts`
- Create: `src/ui/register-card-processor.ts`
- Create: `tests/cloze-display.test.ts`

**Interfaces:**
- Produces: `parseClozeDisplay(compiled: string): ClozeSegment[]`
- Produces: `registerCardProcessor(plugin: Plugin, deps: CardProcessorDeps): void`
- Produces: `CardProcessorDeps { parseContextFor(path): Promise<ParseContext>; resolveCard(path, lineStart): ResolvedCard; syncCard(path, lineStart): Promise<void>; openInAnki(cardId): Promise<void>; statusFor(path, lineStart): CardStatus | 'unvalidated'; subscribe(listener): () => void }`
- `CardWidget` props: `{ card: ParsedCard; status: CardStatus | 'unvalidated'; message?: string; onSync(): void; onOpenAnki(): void }`

- [ ] **Step 1: Write the failing test**

```ts
import { expect, test } from 'bun:test';
import { parseClozeDisplay } from '../src/ui/cloze-display';

test('splits compiled cloze text into text and cloze segments', () => {
	expect(parseClozeDisplay('The capital is {{c1::Canberra::city}}.')).toEqual([
		{ type: 'text', text: 'The capital is ' },
		{ type: 'cloze', answer: 'Canberra', hint: 'city', group: 1 },
		{ type: 'text', text: '.' },
	]);
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `bun test tests/cloze-display.test.ts`
Expected: FAIL because the module is missing.

- [ ] **Step 3: Implement the Svelte UI**

- Add dev dependencies: `svelte`, `svelte-preprocess`, `esbuild-svelte`, `svelte-check`. Add `bun run check` script: `svelte-check --tsconfig tsconfig.json`.
- `esbuild.config.mjs`: add `esbuildSvelte({ compilerOptions: { css: 'injected' }, preprocess: sveltePreprocess() })`.
- `tsconfig.json`: include `src/**/*.svelte`; keep strict; set `verbatimModuleSyntax: true`. Add `src/svelte.d.ts` declaring `*.svelte` as a Svelte 5 `Component`.
- `eslint.config.mts`: ignore `**/*.svelte` (Svelte is checked by `svelte-check`).
- `cloze-display.ts`: parse compiled `{{cN::answer}}` / `{{cN::answer::hint}}` into segments; plain text otherwise.
- `CardWidget.svelte`: props `card`, `status`, `message`, `onSync`, `onOpenAnki`; render model/deck/tags header, front field (first field for normal; cloze field text for cloze), reveal-answer button, remaining fields, status pill, buttons. Use `parseClozeDisplay` and hide answers until revealed.
- `CardWidgetChild.ts`: extends `MarkdownRenderChild`; mounts on `onload`, unmounts on `onunload`.
- `register-card-processor.ts`: `registerMarkdownCodeBlockProcessor('anki', async (source, el, ctx) => { ... })`; parse the block, resolve via deps, mount a child, and register it with `ctx.addChild`.
- `statusFor` returns `new` when the block is unresolved but parseable; `unvalidated` when metadata is missing.
- Do not modify the note from any UI path.

- [ ] **Step 4: Run the checks**

Run: `bun test tests/cloze-display.test.ts && bun run check && bun run build`
Expected: test PASS, svelte-check clean, build produces `main.js` containing the widget.

- [ ] **Step 5: Commit**

```bash
git add package.json bun.lock esbuild.config.mjs tsconfig.json eslint.config.mts src/svelte.d.ts src/ui tests/cloze-display.test.ts
git commit -m "feat: add Svelte inline card widget"
```

---

## Task 10: Settings, metadata cache, commands, report, and orphan cleanup

**Files:**
- Create: `src/anki/metadata.ts`
- Create: `src/sync/report.ts`
- Create: `src/obsidian/settings-tab.ts`
- Create: `src/obsidian/sync-service.ts`
- Create: `src/obsidian/report-modal.ts`
- Create: `src/obsidian/commands.ts`
- Modify: `src/main.ts`
- Create: `tests/report.test.ts`
- Create: `tests/metadata.test.ts`

**Interfaces:**
- Produces: `refreshMetadata(client: AnkiClient, state: PersistedState): Promise<void>`
- Produces: `SyncService` with `syncVault()`, `syncFile(path, lineStart?)`, `resolveCard(path, lineStart)`, `cleanupOrphans()`
- Produces: `registerCommands(plugin: ObsidianToAnkiPlugin): void`
- Produces: `formatSyncReport(result: SyncResult): string` in `src/sync/report.ts`

- [ ] **Step 1: Write the failing test**

```ts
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
			errors: [{ cardId: null, message: 'deck not found' }],
		}),
	).toContain('2 created, 1 updated, 5 skipped, 1 failed');
});
```

```ts
// tests/metadata.test.ts
import { expect, test } from 'bun:test';
import { refreshMetadata } from '../src/anki/metadata';
import { createEmptyState } from '../src/sync/state';

test('caches note types and derives the cloze field', async () => {
	const state = createEmptyState();
	const client = {
		listNoteTypes: async () => [{ id: '1', name: 'Cloze' }],
		getNoteType: async () => ({
			id: '1',
			name: 'Cloze',
			kind: 'cloze',
			fields: [{ name: 'Text' }, { name: 'Back Extra' }],
			templates: [{ name: 'Card 1', question: '{{cloze:Text}}', answer: '{{cloze:Text}}' }],
			css: '',
			sortField: 'Text',
			latexHeader: '',
			latexFooter: '',
			latexSvg: false,
			modifiedAt: '',
		}),
		listDecks: async () => [{ id: '1', name: 'Default', kind: 'normal', presetId: null }],
	} as never;
	await refreshMetadata(client, state);
	expect(state.noteTypes.Cloze?.clozeField).toBe('Text');
	expect(state.decks.Default?.name).toBe('Default');
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `bun test tests/report.test.ts tests/metadata.test.ts`
Expected: FAIL because the modules are missing.

- [ ] **Step 3: Implement the integration layer**

- `metadata.ts`: refresh note types/decks, persist `noteTypes`, `decks`, `metadataUpdatedAt`; derive `kind`, field order, and `clozeField` from `noteTypes.get` templates.
- `settings-tab.ts`: endpoint, API key, defaults, create-missing-decks, allow-duplicates, concurrency, recreate-missing, debug; Test connection button; no auto-sync toggle.
- `sync-service.ts`: owns the sync lock, source provider, parse/match/plan/execute pipeline, status updates, unsaved-buffer notice, and orphan cleanup (explicit confirmation).
- `report-modal.ts`: imports `formatSyncReport` from `src/sync/report.ts`; the modal lists failures, ambiguities, and `needsReview` cards with a guarded retry.
- `commands.ts`: `sync-current-note`, `sync-vault`, `retry-failed-cards`, `test-connection`, `cleanup-orphans`, `show-sync-report`; ribbon icon for sync vault.
- `main.ts`: load settings/state, register settings tab, commands, card processor, vault rename/delete listeners only for index path updates (never sync), and clean up on unload.
- Use Obsidian's `MarkdownRenderer.render` for widget display and for field HTML conversion; strip/report unsupported embedded media.
- Implement `CardProcessorDeps` using `SyncService` and a status event emitter.

- [ ] **Step 4: Run the checks**

Run: `bun test tests/report.test.ts tests/metadata.test.ts && bun run check && bun run build && bun run lint && bun run check:read-only`
Expected: all pass.

- [ ] **Step 5: Commit**

```bash
git add src/anki/metadata.ts src/sync/report.ts src/obsidian src/main.ts tests/report.test.ts tests/metadata.test.ts
git commit -m "feat: wire settings, commands, reports, and orphan cleanup"
```

---

## Task 11: Documentation, release metadata, and final verification

**Files:**
- Modify: `README.md`
- Modify: `manifest.json`
- Modify: `versions.json`
- Modify: `AGENTS.md` if needed for new commands/architecture
- Create: `docs/` user-facing syntax reference (link from README)

**Interfaces:**
- No new code interfaces.

- [ ] **Step 1: Update the user docs**

Document: Bun setup, AnkiConnect v1 install/endpoint, desktop-only, `anki` block syntax, note-level defaults, cloze shorthand, `{Canberra}` examples, explicit sync, orphan cleanup, unsaved buffer behavior, no media support, no auto-sync, and the API v1 smoke-test requirement.

- [ ] **Step 2: Update release metadata**

Keep `manifest.json` id stable; set version `0.1.0`; update `versions.json`; ensure `main.js`, `manifest.json`, and optional `styles.css` are the release artifacts. Do not commit `main.js`.

- [ ] **Step 3: Run the full verification suite**

Run: `bun install --frozen-lockfile && bun test && bun run check && bun run build && bun run lint && bun run check:read-only`
Expected: tests pass, svelte-check clean, build succeeds, lint reports no new errors, read-only check passes.

- [ ] **Step 4: Manual joint smoke test checklist**

Against the installed v1 server, with the user:

- Test connection shows `apiMajor 1` and the Anki version.
- Create a Basic card; sync; verify one note.
- Edit the back; sync; verify the same note updated, no duplicate.
- Insert a card above; sync; verify the new card and old cards.
- Reorder cards; sync; verify identities stay attached.
- Rename/move the note file; sync; verify no duplicates.
- Create a Cloze card with `{Canberra}` and `{1913}`; verify `c1`/`c2`.
- Put `$\frac{1}{2}$` in a cloze field; verify it is untouched.
- Add a temporary validation error; verify no orphan is offered for cleanup.
- Close Anki; sync; verify a clear connection error.
- Open an Anki editor on a note; sync; verify `editorConflict`.
- Remove a card block; verify it becomes orphaned, not deleted; run cleanup and confirm.

- [ ] **Step 5: Commit**

```bash
git add README.md manifest.json versions.json AGENTS.md docs
git commit -m "docs: document Obsidian to Anki MVP"
```

---

## Self-Review Notes

Spec coverage:

- §6 syntax: Tasks 2, 4.
- §7 UI: Task 9.
- §8 identity/state: Tasks 3, 5.
- §9 sync: Tasks 7, 8, 10.
- §10 client: Task 6.
- §11 settings/commands: Task 10.
- §13 read-only invariant: Task 1.
- §15 testing and final smoke: Tasks 1–11.
- §16 milestones: Tasks 1–11 map to M0–M6.

Locked implementation choices:

- Identity similarity uses same-position pairing plus token similarity on the stored `preview` (threshold 0.5); exact hash matching always wins.
- Markdown in card fields is converted with Obsidian's `MarkdownRenderer`; unsupported embeds are reported.
- Persisted state lives in `data.json` via `loadData`/`saveData`; split later only if measurements require it.
- Widget styling is plain; no design work beyond usable MVP.
- No mock AnkiConnect server; the client uses an injected transport fake.
