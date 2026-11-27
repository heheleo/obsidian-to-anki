# How syncing works

This is a guided tour of how **Obsidian to Anki** turns an `anki` block into an Anki note, how it decides whether that note already exists, and what every source file is responsible for.

The short version:

> Obsidian is the source of truth. The plugin reads notes, compiles each block into a card, hashes it, matches it against its own local index, and sends only the resulting creates/updates to AnkiConnect. It never writes to the vault and never pulls Anki edits back.

---

## 1. The mental model

There are three separate data stores:

| Store | Contents | Who owns it |
| --- | --- | --- |
| Markdown note | The `anki` blocks you write | You / Obsidian |
| Plugin state | Card IDs, hashes, Anki note IDs, statuses | The plugin (`data.json`) |
| Anki collection | Notes, cards, decks, review history | Anki |

The plugin keeps the link between a Markdown block and an Anki note in **plugin state**, not in the Markdown and not in Anki. That is why the plugin can sync without adding IDs to your notes.

The trade-off: if the plugin state is lost, the mapping cannot always be reconstructed, and a sync may create duplicate notes.

---

## 2. The pipeline at a glance

```text
Obsidian note
  │
  ├─ source provider: active editor buffer or file on disk
  ▼
parseNoteFile
  ├─ frontmatter defaults
  ├─ find ```anki fences
  ├─ parse YAML in each fence
  ├─ resolve model / deck / tags
  ├─ validate fields
  ├─ compile cloze shorthand
  └─ hash compiled fields
  ▼
ParsedCard[] (one per block, in document order)
  │
  ├─ plugin state: FileEntry + CardEntry
  ▼
matchFile / matchVault
  ├─ exact content-hash matches
  ├─ fallback pairing for edits/inserts/reorders
  ├─ cross-file transfers
  └─ orphan candidates
  ▼
planSync
  ├─ create: no Anki note yet
  ├─ update: content/tags/deck changed
  ├─ skip: hash matches last sync
  ├─ model error: note type changed
  └─ needsReview: previous write outcome unknown
  ▼
executePlan
  ├─ ensure session
  ├─ ensure decks
  ├─ notes.createMany batches
  ├─ notes.update through a worker pool
  ├─ cards.move for deck changes
  ├─ notes.delete only from explicit cleanup
  └─ persist state
  ▼
Sync report + inline card statuses
```

The important separation is **parse → match → plan → execute**. Each stage is independent and testable; only the execution stage talks to Anki.

---

## 3. Stage 1: reading the note

`src/obsidian/source.ts`

The source provider decides what “the file” means:

- If the file is the active Markdown view, it returns `MarkdownView.editor.getValue()`.
  - This includes unsaved editor changes.
  - It is read-only; the plugin never calls `save` or `modify`.
- Otherwise it returns `vault.cachedRead(file)`.

This keeps the inline widget and the sync engine looking at the same content. If you discard unsaved changes later, the next sync sees disk content and updates Anki back.

`src/obsidian/sync-service.ts` chooses which files to parse:

- `syncCurrentNote` — only the active Markdown file.
- `syncFile` — one file (used by the widget).
- `syncVault` — all Markdown files.
- `retryFailed` — files containing retryable errors.

A file is skipped if:

- it is not the active file,
- its `mtime` and `size` match the stored `FileEntry`,
- the settings config revision matches, and
- it has no retryable card errors.

The active file is always parsed because unsaved changes do not change `mtime`.

---

## 4. Stage 2: parsing a note

`src/parser/parse-note.ts`

### 4.1 Frontmatter defaults

The parser reads optional YAML frontmatter:

```yaml
---
anki:
    deck: Languages::Japanese
    model: Basic
    tags: [jp, chapter-1]
---
```

These become the defaults for every block in the file. They are overridden per block.

### 4.2 Finding blocks

`findFences` scans lines for a fence whose info string is exactly `anki`:

````markdown
```anki
Front: 猫
Back: cat
```
````

Each fence records its opening line number and YAML body.

### 4.3 Parsing the block

The block body is parsed with Obsidian’s `parseYaml`. The reserved keys are:

- `deck`
- `model`
- `tags`

Everything else is a field name.

The parser resolves:

1. **Model** — block `model:`, else frontmatter `anki.model`, else the settings “Default note type”.
2. **Deck** — block `deck:`, else frontmatter `anki.deck`, else the settings “Default deck”.
3. **Tags** — frontmatter tags plus block tags, deduplicated.

Model/field validation:

- The model must already be cached from Anki.
- Every field key must be a field on that Anki note type.
- Missing fields become empty strings.
- Values must be scalars; nested maps/lists are errors.
- Tags may be a list or comma-separated string; whitespace in tags is rejected.

### 4.4 Cloze compilation

`src/parser/cloze.ts`

For a cloze model, the cloze field is resolved from the Anki note type:

1. Find the field referenced by `{{cloze:Field}}` in the note type’s templates.
2. If none, use a field named `Text`.
3. If none, use the first field.

The field text is compiled from shorthand:

| Source | Stored in Anki |
| --- | --- |
| `{Canberra}` | `{{c1::Canberra}}` |
| `{Canberra\|city}` | `{{c1::Canberra::city}}` |
| `{2:Paris}` | `{{c2::Paris}}` |
| `{{c1::...}}` | passed through |

Rules:

- Auto-numbered markers get the lowest unused positive group, left to right.
- Repeated explicit groups put multiple deletions on one card.
- `\{`, `\}`, and `\|` escape literals.
- Math (`$...$`, `$$...$$`, `\(...\)`, `\[...\]`), inline code, and fenced code are protected.
- Nested shorthand and unbalanced markers are errors.
- A cloze card with no resulting markers is a validation error.

The compiled text is what is hashed and sent to Anki. The original shorthand remains in the note.

### 4.5 Hashing

`src/sync/hash.ts`

Every parsed card gets:

- `hash` — SHA-256 of canonical JSON:
  ```text
  { model, deck, tags sorted, fields sorted }
  ```
- `fieldHashes` — SHA-256 for each individual field.

Line endings are normalized (`\r\n` → `\n`) before hashing. The hash deliberately excludes:

- file path,
- line position,
- Anki note ID,
- display-only state.

### 4.6 Parse errors freeze the file

`parseNoteFile` returns:

```ts
{
  cards: ParsedCard[],
  issues: ParseIssue[],
  fullyValid: boolean
}
```

If **any** block in a file has a parse or validation issue, `fullyValid` is false. The matcher then performs **no assignments, no creates, and no orphan detection** for that file:

- Valid blocks in the same file do not sync on that run.
- The existing file index is preserved.
- The error is reported.
- The file is reparsed on the next sync because its index was not advanced.

This is deliberately conservative: a typo must never be able to look like “this card was deleted, delete its Anki note.”

---

## 5. Stage 3: identity — which existing Anki note is this block?

This is the core of the plugin.

### 5.1 The local index

State is stored in:

```text
<Vault>/.obsidian/plugins/obsidian-to-anki/data.json
```

Shape:

```json
{
  "settings": { ... },
  "state": {
    "version": 1,
    "configRevision": 0,
    "files": {
      "Notes/Smoke Test.md": {
        "path": "Notes/Smoke Test.md",
        "mtime": 123456789,
        "size": 512,
        "order": ["uuid-1", "uuid-2"],
        "hashes": ["hash-1", "hash-2"]
      }
    },
    "cards": {
      "uuid-1": {
        "id": "uuid-1",
        "file": "Notes/Smoke Test.md",
        "noteId": "1795790750991",
        "cardIds": ["1795790750992"],
        "model": "Basic",
        "deck": "Test::Obsidian",
        "tags": [],
        "hash": "current hash",
        "syncedHash": "last synced hash",
        "syncedFieldHashes": { "Front": "...", "Back": "..." },
        "syncedTags": [],
        "status": "synced",
        "error": null,
        "errorKind": null,
        "lastSyncedAt": 123456789,
        "preview": "What is the capital of Australia?"
      }
    },
    "noteTypes": { ... },
    "decks": { ... },
    "metadataUpdatedAt": 123456789
  }
}
```

- `files[path].order` is the card order for that file.
- `files[path].hashes` is parallel to `order`.
- `cards[uuid]` is the full record for a card.
- `noteId` / `cardIds` are Anki’s IDs.

Internal card IDs are generated with `crypto.randomUUID()` and never written anywhere else.

### 5.2 Matching a changed file

`src/sync/matcher.ts`

For each parsed file, `matchFile` compares the new cards with the previous `FileEntry`:

1. **Exact hash match.**
   For each new card, find an unused old entry with the same hash. Prefer the closest position. Exact hash includes the model, deck, tags, and fields, so this also implies the note type is unchanged.
2. **Fallback pairing.**
   - If the number of unmatched new and old cards is equal, pair them in order. This treats an edit as “same card”.
   - If the counts differ, compare `preview` token similarity. Pairs with a score above `0.5` are paired.
   - Leftover old cards become orphan candidates.
   - Leftover new cards become new cards.
   - If old cards remain unmatched, remaining new cards are reported as ambiguous.
3. **New IDs.**
   New cards receive `crypto.randomUUID()`.
4. **Next file index.**
   The new card IDs and hashes are written into `nextFile.order` / `nextFile.hashes`.

The current fallback pairing does **not** explicitly check that the two cards share the same model. Exact matches cannot cross models because the hash includes `model`, but fallback pairing can. This is a sharp edge if state is inconsistent: a Basic entry can be paired with a Cloze block and show up as a model-change error. The safe fixes are to restore the block’s original model or start the test from a clean state/deck.

### 5.3 Matching across files

`matchVault`:

- runs `matchFile` for each current file,
- finds files that existed in state but no longer exist,
- collects their cards plus per-file orphans as transfer candidates,
- lets a new card in another file claim a candidate by exact hash,
- records transfers and removes the transferred ID from the orphan set.

This is how a file move can keep the same Anki note.

### 5.4 Resolution for the inline widget

`src/sync/resolution.ts`

`resolveCard` re-runs `matchFile` for one file and finds the card at a specific `lineStart`.

The widget uses this to show the right status and “Open in Anki” target. If `getSectionInfo` cannot provide a line, the widget disables sync/open rather than trusting a guessed position.

---

## 6. Stage 4: planning the minimum Anki work

`src/sync/plan.ts`

`planSync` turns matches into a `SyncPlan`:

| Condition | Result |
| --- | --- |
| No local entry, or `noteId === null` | create |
| Persisted status is `needsReview` | skip, report as needs review |
| `card.hash === syncedHash` | skip |
| Model differs from the stored entry | model error |
| Otherwise | update |

An update records:

- changed fields (`diff.ts` compares current field hashes with `syncedFieldHashes`),
- removed fields,
- whether tags changed,
- whether the deck changed.

Orphans and ambiguities pass through unchanged.

Important: the planner uses the **last synced** hashes. The current hash can differ for a reason that produces no field/tag/deck change. The executor handles that case without sending an empty `notes.update` patch.

---

## 7. Stage 5: executing the plan

`src/sync/engine.ts`

### 7.1 Before any card work

1. Mark orphan IDs as `orphaned`.
2. Record model errors.
3. If there are creates or updates, ensure an AnkiConnect session.
4. Ensure every referenced deck exists.

If ensuring the session or decks fails, the error is recorded per card and the sync ends with a report instead of throwing away the whole run.

### 7.2 Creates

Creates are grouped by `(model, deck)` and sent in batches of 50 through:

```text
notes.createMany
```

`src/sync/anki-adapter.ts` sets the duplicate policy from settings.

For each per-item result:

- success: store `noteId`, `cardIds`, `syncedHash`, `syncedFieldHashes`, `syncedTags`, `lastSyncedAt`, status `synced`;
- item error: mark that card `error`.

Each batch saves state.

### 7.3 Updates

Updates run through a bounded pool (`src/utils/pool.ts`), default concurrency 4.

For each update:

1. Build a field patch from changed field hashes.
2. Add tags if they changed.
3. If there is no field or tag work:
   - if the deck changed, call `cards.move`;
   - otherwise reconcile local state without calling Anki.
   - This prevents an empty `notes.update` patch, which AnkiConnect rejects.
4. Otherwise call `notes.update`.
5. If the deck changed, move the note’s cards.
6. On success, update the synced hashes/tags and status.

### 7.4 Missing notes and errors

- `notFound` from `notes.update`: if “Recreate notes deleted in Anki” is on, create a new note and update the index.
- `editorConflict`: mark the card `error`.
- `unknownOutcome`: mark the card `needsReview`. Normal syncs do not retry it; the report offers a guarded retry.
- Other errors: mark `error` with an error kind.

### 7.5 Field HTML

`src/obsidian/card-renderer.ts`

The parser keeps the **source** fields as Markdown/compiled cloze. Before writing to Anki, `sync-service` calls `attachAnkiFields`, which renders each field with Obsidian’s `MarkdownRenderer` and stores the HTML in `card.ankiFields`.

- Hash and identity use the source fields.
- Anki receives `ankiFields` when present.
- The widget renders source fields for display.

### 7.6 Persisting

After execution:

- file entries (`mtime`, `size`, `order`, `hashes`) are updated only after the plan ran;
- missing files are removed from state;
- `configRevision` is synchronized;
- `data.json` is saved;
- status listeners are notified.

If execution fails before that point, the file index is not advanced, so the next sync retries the file.

---

## 8. Stage 6: report and UI

`src/obsidian/sync-service.ts` keeps `lastResult`. `commands.ts` shows a Notice summary and opens `SyncReportModal`.

The report contains:

- created / updated / skipped / failed;
- orphaned / needs-review counts;
- errors;
- ambiguities;
- per-card “Retry anyway” buttons for `needsReview`.

`src/obsidian/report-modal.ts` renders it.

---

## 9. Worked examples

### Add a new Basic card

1. Parser creates a `ParsedCard` with `hash = H1`.
2. Matcher finds no old entry, generates UUID `U1`.
3. Planner says “create”.
4. Executor calls `notes.createMany`.
5. State stores `U1 → noteId N1`, `syncedHash = H1`.
6. File index stores `[U1]` and `[H1]`.

### Edit the Back field

1. Parser creates `H2`.
2. Exact hash `H2` does not match old `H1`.
3. Counts are equal (one old, one new), so fallback pairs them as the same card.
4. Planner sees a field diff.
5. Executor sends `notes.update` with only the changed field.
6. `syncedHash` becomes `H2`.

### Insert a card above

- The existing cards still have exact hashes, so they keep their IDs.
- The new card has no exact match and becomes a new UUID.
- Only the new card is created.

### Reorder cards

- Exact hashes find the same entries regardless of position.
- The file index order changes, but no Anki writes are needed.

### Rename or move the file

- The Obsidian `rename` event updates state paths in `main.ts`.
- If the event was missed, `matchVault` can transfer cards by exact hash from the missing file to the new file.
- No duplicates should be created.

### Delete a block

- The old entry has no new card.
- It becomes an orphan.
- Its Anki note is left alone until you run **Clean up orphaned Anki notes**.

### Change the note type

- `card.model !== entry.model`.
- Planner emits a model error.
- No Anki write happens.
- Anki cannot convert a note type in place. Delete the Anki note or the block and resync.

### Unknown write outcome

- A write timed out after it may have reached Anki.
- Card becomes `needsReview`.
- Normal syncs skip it.
- The report offers a deliberate retry, which may duplicate the note.

---

## 10. File-by-file guide

### Entry point and shared model

| File | Responsibility |
| --- | --- |
| `src/main.ts` | Plugin lifecycle. Loads settings/state, creates `SyncService`, registers the declarative settings tab, commands, the `anki` code-block processor, and the vault rename listener. Saves `{ settings, state }`. |
| `src/settings.ts` | `PluginSettings` shape, defaults, normalization, tag parsing. |
| `src/types.ts` | Shared types: `ParsedCard`, `CardEntry`, `FileEntry`, `PersistedState`, statuses, error kinds. |
| `src/svelte.d.ts` | Type declaration for importing `.svelte` components. |

### Parser

| File | Responsibility |
| --- | --- |
| `src/parser/parse-note.ts` | Frontmatter defaults, fence discovery, YAML parsing, model/deck/tag resolution, field validation, cloze compilation, preview, hashing. |
| `src/parser/cloze.ts` | Single-brace cloze compiler: auto/explicit groups, hints, escapes, math/code protection, native passthrough. |
| `src/parser/validate.ts` | Note-type metadata, tag normalization, scalar conversion, cloze-field resolution. |

### Sync core

| File | Responsibility |
| --- | --- |
| `src/sync/hash.ts` | SHA-256 canonical card hash and per-field hashes. |
| `src/sync/state.ts` | Empty-state creation and defensive normalization of `data.json` state. |
| `src/sync/matcher.ts` | Per-file identity matching, fallback pairing, cross-file transfers, orphan candidates. |
| `src/sync/resolution.ts` | Resolves the card at a specific line for the widget. |
| `src/sync/diff.ts` | Field and tag diffing against the last synced state. |
| `src/sync/plan.ts` | Classifies each match as create/update/skip/model error/needs review. |
| `src/sync/engine.ts` | Executes a plan: batching, worker pool, patches, moves, recreate, errors, state updates. |
| `src/sync/anki-adapter.ts` | Converts `AnkiClient` into the narrow `SyncAnki` interface used by the engine; applies duplicate/deck settings. |
| `src/sync/retry.ts` | Finds files with retryable card errors. |
| `src/sync/report.ts` | Formats sync counts/errors for Notices and reports. |

### AnkiConnect

| File | Responsibility |
| --- | --- |
| `src/anki/types.ts` | Wire-level API types: JSON-RPC envelopes, notes, decks, note types, operations. |
| `src/anki/errors.ts` | `AnkiConnectError` and mapping from JSON-RPC error replies. |
| `src/anki/client.ts` | JSON-RPC transport, request IDs, auth, sessions, timeouts, retries, `api.describe` v1 gate, CRUD methods, operation polling, debug logging. |
| `src/anki/metadata.ts` | Refreshes cached note types and decks; derives the cloze field from templates. |

### Obsidian integration

| File | Responsibility |
| --- | --- |
| `src/obsidian/source.ts` | Chooses active editor buffer or disk content. |
| `src/obsidian/sync-service.ts` | The orchestration layer: metadata, file selection, parse, match, plan, attach HTML fields, execute, persist, report, status events, connection test, orphan cleanup, widget callbacks. |
| `src/obsidian/card-renderer.ts` | Renders Markdown to an element or to HTML with a short-lived Obsidian `Component`. |
| `src/obsidian/orphan-cleanup.ts` | Lists orphaned notes, confirms deletion, deletes by Anki note ID, removes only successful entries. |
| `src/obsidian/report-modal.ts` | Sync report and orphan-cleanup modals. |
| `src/obsidian/settings-tab.ts` | Declarative settings definitions plus `getControlValue` / `setControlValue` persistence. |
| `src/obsidian/commands.ts` | Command-palette commands and ribbon icon. |

### Svelte UI

| File | Responsibility |
| --- | --- |
| `src/ui/CardWidget.svelte` | The inline card: header, status, tags, front/back, cloze reveal, Markdown rendering, Sync note / Open in Anki buttons. |
| `src/ui/CardWidgetChild.ts` | Obsidian `MarkdownRenderChild` wrapper: mounts/unmounts Svelte, keeps a status store, refreshes on plugin events. |
| `src/ui/register-card-processor.ts` | Registers the `anki` code-block processor, parses the block, resolves its state, mounts the widget. |
| `src/ui/cloze-display.ts` | Turns compiled `{{cN::...}}` text into display segments. |

### Utilities and tooling

| File | Responsibility |
| --- | --- |
| `src/utils/errors.ts` | `messageOf(error)`. |
| `src/utils/guards.ts` | `isRecord`. |
| `src/utils/pool.ts` | Bounded worker pool for updates. |
| `scripts/check-read-only.ts` | Scans `src` for forbidden vault/editor write APIs. Run with `bun run check:read-only`. |

### Tests

| File | Covers |
| --- | --- |
| `tests/parser/cloze.test.ts` | Shorthand, hints, explicit groups, escapes, math/code protection, malformed input. |
| `tests/parser/parse-note.test.ts` | Basic/cloze parsing, defaults, overrides, validation, line numbers. |
| `tests/hash.test.ts` | Canonical hashing and field changes. |
| `tests/state.test.ts` | Empty state and corrupt-state normalization. |
| `tests/settings.test.ts` | Defaults and clamping. |
| `tests/source.test.ts` | Active-buffer vs disk source. |
| `tests/matcher.test.ts` | Insertion, partial files, missing files, cross-file transfer. |
| `tests/resolution.test.ts` | Line resolution. |
| `tests/plan.test.ts` | Create/update/skip/model/needsReview/orphan planning. |
| `tests/engine.test.ts` | Create batching, empty patches, deck moves, errors, concurrency, saves. |
| `tests/anki-client.test.ts` | Envelope, v1 gate, errors, stale session, timeout, operations, createMany. |
| `tests/metadata.test.ts` | Note-type/deck cache and cloze-field derivation. |
| `tests/report.test.ts` | Report formatting. |
| `tests/cloze-display.test.ts` | Display segments. |
| `tests/retry.test.ts` | Retryable file selection. |
| `tests/read-only.test.ts` | Forbidden API scanner. |
| `tests/helpers.ts` | Card/entry fixtures. |

### Project configuration and docs

| File | Responsibility |
| --- | --- |
| `package.json` | Bun scripts: build, dev, test, check, lint, check:read-only, bump. |
| `bun.lock` | Bun dependency lockfile. |
| `esbuild.config.mjs` | Bundles `src/main.ts` into `main.js`; compiles Svelte with CSS injected. |
| `tsconfig.json` | Strict TypeScript; bundler module resolution; includes `.svelte`. |
| `manifest.json` | Obsidian plugin ID/name/version/min app version/desktop flag. |
| `versions.json` | Plugin version → minimum Obsidian version. |
| `version-bump.ts` | Bumps package/manifest/versions and creates a correctly named tag. |
| `eslint.config.mts` | ESLint plus Obsidian plugin rules. |
| `styles.css` | Global styles (error output). |
| `.github/workflows/lint.yml` | CI: install, build, test, svelte-check, read-only check, lint. |
| `.github/workflows/release.yml` | Build and attach release artifacts. |
| `README.md` | User setup, syntax, behavior, limitations. |
| `docs/syntax.md` | Detailed card syntax. |
| `docs/ANKICONNECT_API_V1.md` | API reference used by the client. |
| `docs/how-sync-works.md` | This document. |
| `AGENTS.md` | Contributor/agent guidance. |
| `data.json` | Runtime plugin state, inside the vault; not committed. |

---

## 11. Statuses

Persisted statuses:

- `new` — no Anki note yet.
- `synced` — last sync succeeded.
- `error` — retryable or terminal failure.
- `needsReview` — write outcome unknown; do not auto-retry.
- `orphaned` — block disappeared; note not deleted.

`modified` is not persisted. It is computed when the widget asks for status:

```text
noteId exists and current hash ≠ synced hash → modified
```

---

## 12. Failure semantics

### Partial/validation error in a file

- No matching, creates, or orphan detection for that file.
- File index is not advanced.
- Error is reported.
- Fix the block and sync again.

### Model change

- Not applied. Anki cannot change note type.
- Delete the Anki note or the block, then resync.
- The current fallback matcher does not check model when pairing unmatched cards, so inconsistent state can produce this error even when the source looks correct.

### Unknown write result

- `needsReview`; no automatic retry.
- The report offers an explicit retry that may duplicate the note.

### Anki note deleted

- `notes.update` returns `notFound`.
- If enabled, the executor recreates the note and updates the index.
- Review history for that note is lost.

### State lost

- The plugin cannot reliably reconstruct the mapping.
- New Anki notes may be created for existing blocks.

### Empty patch

- Older builds could send `patch: {}` for a deck-only or hash-only update, which AnkiConnect rejects.
- Current engine moves cards directly for deck-only updates and skips API calls when there is no field/tag work.

---

## 13. Debugging checklist

1. **Check the note source.** Are the models/decks/fields valid? Is there frontmatter?
2. **Check the inline card header.** Does it show the expected model/deck?
3. **Run `Test connection`.** It should show `AnkiConnect v1`.
4. **Open the report.** Errors and needs-review rows are listed there.
5. **Enable `Debug logging`.** Requests and transport errors are logged with `[obsidian-to-anki]`.
6. **Inspect `data.json`.** Look at `files[path].order/hashes` and `cards[id].model/noteId/status`.
7. **Do not delete `data.json` casually.** Without it, resync may duplicate notes.
8. **Use a scratch vault/deck** for experiments.

---

## 14. Known limitations

- Desktop only; AnkiConnect is local.
- One-way push; Anki edits are ignored.
- No media upload.
- No auto-sync; explicit commands only.
- No two-way deletion or scheduling sync.
- State is local; loss can cause duplicates.
- Fallback identity matching is heuristic; no author-supplied IDs.
- Fallback pairing does not currently filter by note model.
- The report shows internal card IDs for card-level errors; this is a debugging aid, not a stable user-facing identity.
