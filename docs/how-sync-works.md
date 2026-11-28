# How syncing works

This is a guided tour of how **Obsidian to Anki** turns an `anki` block into an Anki note, how it decides whether that note already exists, and what every source file is responsible for.

The short version:

> Obsidian is the source of truth. The plugin reads notes, compiles each block into a card, and uses a stable UUID embedded after the block as the card’s identity. It writes that UUID once when a block does not have one, then sends only the resulting creates/updates to AnkiConnect. It never pulls Anki edits back.

---

## 1. The mental model

There are three separate data stores:

| Store | Contents | Who owns it |
| --- | --- | --- |
| Markdown note | The `anki` blocks you write, plus hidden `<!-- anki-card: ... -->` UUID comments | You / Obsidian (plugin inserts only the ID comment) |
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
  ├─ read the embedded UUID comment
  └─ hash compiled fields
  ▼
ParsedCard[] with sourceId (one per block, in document order)
  │
  ├─ if any sourceId is missing:
  │    legacy hash match → write UUID comment → reparse
  │
  ├─ plugin state: FileEntry + CardEntry
  ▼
matchFile / matchVault
  ├─ direct sourceId lookup
  ├─ duplicate-ID conflicts
  ├─ legacy fallback only for blocks without IDs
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

### 4.7 The embedded UUID comment

A block may be followed by a hidden HTML comment:

````markdown
```anki
Front: 猫
Back: cat
```
<!-- anki-card: 550e8400-e29b-41d4-a716-446655440000 -->
````

- The comment must be on the line immediately after the closing fence. The parser tolerates up to two blank lines before it, but the writer always inserts it immediately.
- The UUID is a canonical 8-4-4-4-12 hex string, generated by `crypto.randomUUID()`.
- The comment is hidden in Reading view and in rendered Live Preview; it is visible in source mode.
- The parser validates the UUID. A malformed or duplicate UUID in the same file is a parse error; the file does not sync.
- The parser records `sourceId` on the card and `lineEnd` for the closing fence. The writer needs `lineEnd` to insert the comment without re-parsing the file.
- The plugin writes **only** this comment. It never edits fields, decks, models, or other source content.
- If a block already has a comment, it is not rewritten. The operation is idempotent.

---

## 5. Stage 3: identity — a UUID in the note, a note ID in state

### 5.1 Two identifiers

The plugin now deals with two different IDs:

| Identifier | Where it lives | Purpose |
| --- | --- | --- |
| **Card UUID** | `<!-- anki-card: ... -->` in the Markdown, and `CardEntry.id` / `data.json` keys | Stable identity of the block |
| **Anki note ID** | `CardEntry.noteId`, `CardEntry.cardIds` in `data.json` | The actual Anki record |

The UUID is the same value in the Markdown and the state key. That makes the link searchable: find the comment in the note, then look up the same UUID in `data.json`.

The UUID is **not** written to Anki in this change. The note-ID mapping still lives only in `data.json`.

### 5.2 The local index

State is stored in:

```text
<Vault>/.obsidian/plugins/obsidian-to-anki/data.json
```

Relevant shape:

```json
{
  "state": {
    "version": 1,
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
        "preview": "What is the capital of Australia?",
        "error": null,
        "errorKind": null,
        "lastSyncedAt": 123456789
      }
    },
    "configRevision": 0,
    "noteTypes": {},
    "decks": {},
    "metadataUpdatedAt": null
  }
}
```

- `files[path].order` and `hashes` are still present during the migration. They support the legacy hash path and file change detection. Once every block has an ID, they can be reduced or removed in a cleanup change.
- `configRevision` forces a reparse when defaults change.
- `noteTypes` and `decks` cache Anki metadata; `metadataUpdatedAt` controls refresh.
- `cards[uuid]` is the authoritative record for that block.
- `hash` is the current content hash; `syncedHash` is the last successfully synced hash.
- `hash !== syncedHash` means the card is modified even though `modified` is not stored.

### 5.3 A block that already has an ID

1. Parser reads `sourceId`.
2. Matcher looks up `state.cards[sourceId]`.
3. If the entry exists — possibly transferred from a file that was moved — the block is assigned directly. Hash matching is not used for identity.
4. If the block content changed, the planner sees `hash !== syncedHash` and plans an update.
5. If the hash is unchanged, the card is skipped.

This is the path that removes the old “guess which note this is” logic.

### 5.4 A new block

1. Parser finds no ID comment.
2. The legacy matcher checks whether this block corresponds to an existing entry (for example, a block added before the migration).
3. If no existing entry matches, the plugin generates a UUID.
4. The writer inserts the comment after the closing fence.
5. The file is reparsed so the new comment and line numbers are present.
6. The matcher now sees a `sourceId` with no entry and assigns the same UUID as a new card.
7. The planner creates the Anki note and stores `noteId` under that UUID.

### 5.5 Migrating existing blocks

Existing notes have no ID comment. The migration path is:

1. Parse the file.
2. Run the legacy hash matcher against the previous `FileEntry`.
3. For a matched card, use the **existing** `CardEntry.id` as the UUID. Do not generate a new one; that would orphan the existing Anki note.
4. For an unmatched new card, generate a new UUID.
5. If the old file path is missing (external move), reuse the exact-hash card ID from that missing file; if its content changed too, the ID cannot be preserved automatically.
6. Write all missing comments.
7. Reparse the file.
8. Continue with normal explicit-ID matching and planning.

The **Embed card identifiers** command performs steps 1–5 without syncing Anki, so a vault can be prepared before a sync. It requires the note-type cache from one prior Anki connection, and it reports files it could not migrate.

### 5.6 Duplicate UUIDs

A UUID must identify exactly one block.

- Two blocks with the same UUID in one file: parse error; the file does not sync.
- The same UUID in two live, indexed files: conflict; neither block writes to Anki.
- A file that has never been indexed can hide a duplicate until **Sync vault** parses it.
- A UUID in a file but no state entry: treated as a new card. This is safe for a genuinely new ID, but if state was lost it may duplicate an existing Anki note.

### 5.7 Moves, deletes, and orphans

With explicit IDs:

- A block moved to another file carries its UUID. The state entry’s `file` is updated. If the old file no longer contains that UUID, it is a move, not an orphan.
- A block whose UUID is still present in another live file is a duplicate conflict, not a move.
- A removed block has no parsed UUID in its file, so its card becomes orphaned.
- A deleted file with no UUID elsewhere orphans its cards.
- The old cross-file hash transfer is only a migration fallback for blocks without IDs. Once IDs are present, moves are explicit.

### 5.8 Resolution for the inline widget

`src/sync/resolution.ts` finds the card at a `lineStart` and prefers its `sourceId`.

- If the block has an ID and the state entry exists, the widget gets that entry directly.
- If the block is new and has no ID yet, the widget shows the parsed card; syncing embeds the ID first.
- If `getSectionInfo` cannot provide a line, the widget disables sync/open rather than guessing a position.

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
- any missing UUID comments were already written and the file reparsed before the plan;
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

1. Parser finds no ID comment.
2. Legacy matcher finds no existing entry.
3. Plugin generates UUID `U1` and writes `<!-- anki-card: U1 -->`.
4. Reparse sees `sourceId = U1`.
5. Planner says “create”; executor calls `notes.createMany`.
6. State stores `U1 → noteId N1`, `syncedHash = H1`.
7. File index stores `U1` and `H1`.

### Edit the Back field

1. Parser reads the existing UUID `U1`.
2. Matcher looks up `state.cards[U1]` directly; no hash guessing.
3. `hash` is `H2`, `syncedHash` is `H1`, so the planner sees a modification.
4. Executor sends `notes.update` with only the changed field.
5. `syncedHash` becomes `H2`.

### Insert a card above

- The existing card keeps `U1`; no matching is needed.
- The new block has no ID, gets `U2`, and is written and reparsed.
- Only the new note is created.

### Reorder cards

- Each block carries its own UUID.
- The file order changes, but identity does not. No Anki writes are needed.

### Rename or move the file

- The Obsidian `rename` event updates state paths.
- If the event was missed, the next scan sees `U1` in the new file. The state entry for `U1` is updated to the new path.
- If the UUID has not been written yet, migration looks for an exact-hash card in a missing state file and reuses that ID. If the content changed at the same time, it may generate a new ID and require manual repair.

### Delete a block

- The UUID disappears from the file.
- Its state entry has no parsed block, so it becomes an orphan.
- The Anki note is left alone until **Clean up orphaned Anki notes** is confirmed.

### Change the note type

- The UUID still points at the old entry.
- `card.model !== entry.model` produces a model error.
- No Anki write happens.
- Anki cannot convert a note type in place. Delete the Anki note or the block and resync.

### Duplicate a block without changing its UUID

- Two parsed cards share one UUID.
- The file is rejected before planning; no Anki write happens.
- Remove or change one comment, or delete one block.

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
| `src/parser/parse-note.ts` | Frontmatter defaults, fence discovery, ID-comment association, YAML parsing, model/deck/tag resolution, field validation, cloze compilation, preview, hashing. |
| `src/parser/card-id.ts` | UUID syntax, validation, parsing the `<!-- anki-card: ... -->` comment, and formatting it. |
| `src/parser/cloze.ts` | Single-brace cloze compiler: auto/explicit groups, hints, escapes, math/code protection, native passthrough. |
| `src/parser/validate.ts` | Note-type metadata, tag normalization, scalar conversion, cloze-field resolution. |

### Sync core

| File | Responsibility |
| --- | --- |
| `src/sync/hash.ts` | SHA-256 canonical card hash and per-field hashes. |
| `src/sync/state.ts` | Empty-state creation and defensive normalization of `data.json` state. |
| `src/sync/matcher.ts` | Explicit `sourceId` lookup, duplicate-ID conflicts, move/orphan reconciliation, and the legacy hash fallback used only before a block is migrated. |
| `src/sync/uuid-insert.ts` | Pure insertion of ID comments after closing fences, plus mapping missing cards to their assigned UUIDs. |
| `src/sync/resolution.ts` | Resolves the card/state entry at a specific line for the widget, preferring the embedded UUID. |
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
| `src/obsidian/sync-service.ts` | The orchestration layer: metadata, file selection, parse, ID migration/write, match, plan, attach HTML fields, execute, persist, report, status events, connection test, orphan cleanup, widget callbacks. |
| `src/obsidian/uuid-writer.ts` | The only vault-writing module: inserts ID comments into the active editor buffer or through `vault.process`. |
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
| `scripts/check-read-only.ts` | Scans `src` for forbidden vault/editor write APIs, with a single allowlisted path: `src/obsidian/uuid-writer.ts`. Run with `bun run check:read-only`. |

### Tests

| File | Covers |
| --- | --- |
| `tests/parser/card-id.test.ts` | UUID comment syntax, validation, formatting. |
| `tests/parser/cloze.test.ts` | Shorthand, hints, explicit groups, escapes, math/code protection, malformed input. |
| `tests/parser/parse-note.test.ts` | Basic/cloze parsing, defaults, overrides, ID comments, duplicates, validation, line numbers. |
| `tests/uuid-insert.test.ts` | Comment insertion order, indentation, idempotence. |
| `tests/uuid-migration.test.ts` | Mapping missing IDs to assignments/new cards. |
| `tests/hash.test.ts` | Canonical hashing and field changes. |
| `tests/state.test.ts` | Empty state and corrupt-state normalization. |
| `tests/settings.test.ts` | Defaults and clamping. |
| `tests/source.test.ts` | Active-buffer vs disk source. |
| `tests/matcher.test.ts` | Explicit IDs, duplicate conflicts, legacy insertion/partial/missing-file behavior, model guard. |
| `tests/resolution.test.ts` | Line resolution. |
| `tests/plan.test.ts` | Create/update/skip/model/needsReview/orphan planning. |
| `tests/engine.test.ts` | Create batching, empty patches, deck moves, errors, concurrency, saves. |
| `tests/anki-client.test.ts` | Envelope, v1 gate, errors, stale session, timeout, operations, createMany. |
| `tests/metadata.test.ts` | Note-type/deck cache and cloze-field derivation. |
| `tests/report.test.ts` | Report formatting. |
| `tests/cloze-display.test.ts` | Display segments. |
| `tests/retry.test.ts` | Retryable file selection. |
| `tests/read-only.test.ts` | Forbidden API scanner and the UUID-writer allowlist. |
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

- A UUID points at an existing note with a different model.
- Not applied. Anki cannot change note type.
- Delete the Anki note or the block, then resync.
- The migration fallback only pairs cards with the same model; an intentional model change on an existing UUID is still blocked.

### Unknown write result

- `needsReview`; no automatic retry.
- The report offers an explicit retry that may duplicate the note.

### Anki note deleted

- `notes.update` returns `notFound`.
- If enabled, the executor recreates the note and updates the index.
- Review history for that note is lost.

### State lost

- The UUID comments still identify blocks, but the UUID→Anki-note-ID mapping is gone.
- The plugin cannot know which existing Anki note belongs to a comment.
- New Anki notes may be created for existing blocks; keep backups of `data.json`.

### Duplicate UUID

- The same UUID appears twice in one file, or in two live files.
- The conflict is reported before planning; no Anki writes happen for that UUID.
- Fix the comments or delete one block. Never duplicate a comment by copying a whole block.

### UUID write failure

- The plugin could not insert the comment (permissions, read-only file, editor error).
- That file’s sync is aborted before any Anki create/update.
- Fix the file/permission and retry; already-written comments are idempotent.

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
- Existing blocks still use the legacy hash fallback until they are migrated; this is transitional.
- Embedded UUIDs identify blocks locally but are not stored in Anki, so state loss can still cause duplicates.
- HTML comments can be removed by external formatters or a user editing source; a missing comment is re-created on the next sync.
- The report shows internal card IDs for card-level errors; with embedded UUIDs these IDs are also searchable in the source.
- The plugin writes only ID comments; it still never writes card content, decks, or models.

---

## 15. Complexity impact and cleanup path

This is the main reason to adopt embedded UUIDs: it moves complexity out of **guessing identity** and into a small, explicit write path.

### Where complexity lives today

Approximate sizes on the current tree:

| Area | Lines | Why it is complex |
| --- | ---: | --- |
| `src/sync/matcher.ts` | ~330 | Exact-hash, equal-count pairing, token similarity, cross-file transfer, orphan candidates |
| `src/sync/state.ts` | ~193 | Normalizes `FileEntry.order/hashes` and all card fields |
| `src/sync/resolution.ts` | ~42 | Re-runs matching to find a card by line |
| `src/obsidian/sync-service.ts` | ~457 | File selection, matching, planning, execution, metadata, UI callbacks |

### What changes

| Area | With embedded UUIDs |
| --- | --- |
| Identity | Direct `state.cards[sourceId]` lookup |
| Matcher | Legacy hash fallback only for blocks missing an ID; explicit-ID conflicts are a small reconciliation pass |
| Resolution | Find by `sourceId`/line instead of re-matching |
| `FileEntry` | `order/hashes` become optional migration data; after cleanup, just mtime/size/id set |
| `preview` | Only needed by the legacy fallback and diagnostics; removable later |
| New code | ID parser, pure inserter, writer, duplicate checks, migration command |
| Writes | A narrowly allowlisted writer, instead of no writes at all |

### Net effect

- **During the transition:** total line count may stay roughly flat or grow slightly, because both the ID path and the legacy migration path exist.
- **After the cleanup release:** the fallback matcher, similarity code, cross-file hash transfer, `preview`, and `FileEntry.hashes/order` can be removed. The remaining identity code is much smaller and has far fewer failure modes.
- **Conceptual complexity** drops immediately: one UUID means one block means one state entry. There is no ambiguity about which note was edited, inserted, or reordered.
- **Operational complexity** rises: the plugin now writes to the vault, so permissions, active-buffer handling, idempotence, duplicate detection, and state-loss recovery need care.

### Cleanup sequence after migration

Do not delete the legacy path until every block in the target vaults has been migrated.

1. Migrate all blocks with the **Embed card identifiers** command or normal syncs.
2. Verify that every parsed card has `sourceId` and every file has unique IDs.
3. Remove the legacy exact/fallback pairing and cross-file hash transfer from `matcher.ts`.
4. Make `sourceId` required in the parser; treat a missing ID as a new block that gets one immediately.
5. Drop `FileEntry.order/hashes` and `CardEntry.preview`.
6. Reduce `matcher.ts` to ID reconciliation, or remove it and fold the logic into the sync service.
7. Keep the read-only guard allowlist as narrow as possible.

### Bottom line

If the legacy path is removed after migration, the overall program becomes simpler and the hardest class of bugs — “this block was matched to the wrong note” — largely disappears. If both paths are kept forever, the codebase becomes larger and harder to reason about. The cleanup phase is part of the design, not an optional refactor.

See [the implementation plan](superpowers/plans/2026-11-28-embedded-card-uuids.md) for the task breakdown.
