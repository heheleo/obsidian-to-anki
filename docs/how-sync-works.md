# How syncing works

The plugin treats your notes as the source of truth. It reads `anki` blocks, compiles each one into a card, and pushes the result to Anki through AnkiConnect. It never reads edits back from Anki.

Each synced block carries a hidden UUID comment:

````markdown
```anki
Front: 猫
Back: cat
```
<!-- anki-card: 550e8400-e29b-41d4-a716-446655440000 -->
````

That comment is normally the only thing the plugin writes to your vault. **Edit** can also rewrite a card's block body. The UUID is the key to a record in the plugin's state file. That record tells the plugin which Anki note belongs to the block, so a later sync updates that note instead of creating a new one.

## Where the data lives

| Store | What it holds | Who writes it |
| --- | --- | --- |
| Markdown notes | Your `anki` blocks and the `<!-- anki-card: ... -->` comments | You, plus the plugin for comments only |
| Plugin state | Card UUIDs, hashes, Anki note IDs, statuses, cached note types and decks | The plugin (`data.json`) |
| Anki collection | Notes, cards, decks, review history | Anki |

The mapping from a block's UUID to its Anki note ID lives in plugin state, not in the note and not in Anki. The UUID in the note is the key to that state. If `data.json` is lost, the mapping is gone: the comments still identify blocks, but the plugin no longer knows which Anki note each one owns, and the next sync can create duplicates.

## The pipeline

```text
sync command
  │
  ├─ refresh note-type and deck cache when stale (AnkiConnect)
  ▼
Markdown note
  │
  ├─ read: editor buffer if the note is open, otherwise the file on disk
  ▼
parse
  ├─ frontmatter defaults
  ├─ find ```anki fences
  ├─ parse YAML, resolve model / deck / tags
  ├─ validate fields, compile cloze
  ├─ read the UUID comment
  └─ hash the compiled fields
  ▼
ensure IDs
  └─ write a fresh UUID for any block that has none
  ▼
match against plugin state
  ├─ look up the UUID entry
  └─ detect duplicate IDs, moves, and orphans
  ▼
plan
  ├─ create
  ├─ update
  ├─ skip
  └─ model error or needs review
  ▼
execute
  ├─ ensure session and decks
  ├─ notes.createMany in batches
  ├─ notes.update through a worker pool
  ├─ cards.move for deck changes
  └─ save state
  ▼
Sync report and inline card statuses
```

Only the execute stage sends card changes to Anki. Everything before it works on local data, apart from the metadata refresh at the start. Parsing, matching, and planning each have their own module and tests.

## Reading the note

`src/obsidian/source.ts` decides what "the note" means:

- If the file is open in a Markdown view, the plugin reads `editor.getValue()`, including unsaved changes. It never calls `save` or `modify` on the view.
- Otherwise it reads `vault.cachedRead(file)`.

This keeps the inline widget and the sync engine looking at the same text. If you discard unsaved changes, the next sync reads the file from disk and pushes that version to Anki.

`src/obsidian/sync-service.ts` picks which files to parse:

- **Sync current note** parses the active file.
- **Sync vault** parses every Markdown file.
- The widget's **Sync note** button syncs that one file.
- **Retry failed cards** parses files that contain retryable errors.

A file is skipped when all of these are true: it is not open in an editor, its `mtime` and `size` match the stored file entry, the settings revision is unchanged, and it has no retryable card errors. Open files are always parsed, because unsaved edits do not change `mtime`.

## Parsing

The parser is in `src/parser/parse-note.ts`.

### Defaults from frontmatter

The parser reads optional YAML frontmatter and uses it as the default for every block in the file:

```yaml
---
anki:
    deck: Languages::Japanese
    model: Basic
    tags: [jp, chapter-1]
---
```

A block can override any of these.

### Finding blocks

`findFences` scans lines for a fenced block whose info string is exactly `anki`:

````markdown
```anki
Front: 猫
Back: cat
```
````

Each fence records its opening line and its YAML body.

### Fields, model, deck, and tags

The block body is parsed with Obsidian's `parseYaml`. `deck`, `model`, and `tags` are reserved; every other key is a field name.

Anki's interface calls it a note type. The AnkiConnect API calls it a model, and the settings and state file use that name too. This document uses both.

Resolution order:

1. **Model**: block `model`, then frontmatter `anki.model`, then the **Default note type** setting.
2. **Deck**: block `deck`, then frontmatter `anki.deck`, then the **Default deck** setting.
3. **Tags**: frontmatter tags plus block tags, with duplicates removed.

Validation:

- The model must already be in the note-type cache, which is filled by an earlier Anki connection.
- Every field name must exist on that note type.
- Missing fields are sent as empty strings.
- Field values must be scalars. A nested map or list is an error.
- Tags can be a list or a comma-separated string. Whitespace inside a tag is rejected.

### Cloze

Cloze compilation lives in `src/parser/cloze.ts`.

For a cloze model, the plugin picks the cloze field in this order:

1. The field referenced by `{{cloze:Field}}` in the note type's templates.
2. A field named `Text`.
3. The first field on the note type.

The field text is compiled from shorthand:

| You write | Anki stores |
| --- | --- |
| `{Canberra}` | `{{c1::Canberra}}` |
| `{Canberra\|city}` | `{{c1::Canberra::city}}` |
| `{2:Paris}` | `{{c2::Paris}}` |
| `{{c1::...}}` | passed through unchanged |

Compilation rules:

- Auto-numbered markers take the lowest unused positive group, left to right.
- Repeating an explicit group number puts several deletions on one card.
- `\{`, `\}`, and `\|` escape literal characters.
- Math (`$...$`, `$$...$$`, `\(...\)`, `\[...\]`), inline code, and fenced code are left alone.

### Math for Anki

The source keeps Obsidian's dollar delimiters. Before rendering a field for Anki, `src/parser/math.ts` extracts math outside code, renders a placeholder instead, and restores it as Anki syntax:

- inline `$x$` becomes `\(x\)`
- display `$$x$$` becomes `\[x\]`
- existing `\(...\)` and `\[...\]` pass through

Math characters are HTML-escaped (`<`, `>`, `&`) before insertion. Escaped dollars, inline code, and fenced code are not transformed.
- Nested shorthand and unbalanced markers are errors.
- A cloze block with no markers after compilation is a validation error.

The compiled text is what gets hashed and sent to Anki. Your note keeps the shorthand.

### Hashes

Hashing lives in `src/sync/hash.ts`.

Each parsed card gets two hashes:

- `hash`, a SHA-256 of canonical JSON: `{ model, deck, tags sorted, fields sorted }`.
- `fieldHashes`, one SHA-256 per field.

Line endings are normalized before hashing (`\r\n` becomes `\n`). The hash leaves out the file path, the line number, the Anki note ID, and display-only state, so moving or reordering a block does not look like a content change.

### A bad block stops the whole file

`parseNoteFile` returns `cards`, `issues`, and `fullyValid`. If any block in a file has a parse or validation problem, `fullyValid` is false. The matcher then returns nothing for that file: no assignments, no creates, no orphan detection. Valid blocks in the same file wait for the next run, the file index is not advanced, and the error is reported.

One bad block holds up the rest of the file. The upside is that a typo cannot be mistaken for a deleted card.

### The UUID comment

A block may be followed by a hidden HTML comment:

````markdown
```anki
Front: 猫
Back: cat
```
<!-- anki-card: 550e8400-e29b-41d4-a716-446655440000 -->
````

- The comment belongs on the line after the closing fence. The parser tolerates up to two blank lines before it; the writer always inserts it directly after the fence.
- The UUID is an 8-4-4-4-12 hex string generated by `crypto.randomUUID()`. Uppercase input is normalized to lowercase.
- Obsidian hides the comment in Reading view and rendered Live Preview. It is visible in source mode.
- A malformed UUID, or the same UUID twice in one file, is a parse error and stops that file.
- The parser records `sourceId` on the card and `lineEnd` for the closing fence. The writer needs `lineEnd` to insert a comment without re-parsing.
- The plugin writes this comment automatically. The **Edit** modal can also rewrite the block body. It never edits decks, models, frontmatter, or unrelated note content.
- A block that already has a comment is left alone, so running the writer twice changes nothing.

## Identity

### Two identifiers

| Identifier | Where it lives | What it identifies |
| --- | --- | --- |
| Card UUID | The `<!-- anki-card: ... -->` comment, and the key in `state.cards` | One block in your notes |
| Anki note ID | `noteId` and `cardIds` in `data.json` | One note and its cards in Anki |

The same UUID appears in the note and as the state key, so finding a block's state is a lookup. Anki never sees the UUID; the note ID mapping stays in `data.json`.

### The state file

Plugin state lives in:

```text
<Vault>/.obsidian/plugins/obsidian-to-anki/data.json
```

`data.json` holds `{ settings, state }`. The state part looks like this:

```json
{
  "version": 1,
  "configRevision": 0,
  "files": {
    "Notes/Japanese.md": {
      "mtime": 1764000000000,
      "size": 512
    }
  },
  "cards": {
    "550e8400-e29b-41d4-a716-446655440000": {
      "file": "Notes/Japanese.md",
      "noteId": "1795790750991",
      "cardIds": ["1795790750992"],
      "model": "Basic",
      "deck": "Languages::Japanese",
      "tags": ["jp"],
      "hash": "current hash",
      "syncedHash": "last synced hash",
      "syncedFieldHashes": { "Front": "...", "Back": "..." },
      "syncedTags": ["jp"],
      "status": "synced",
      "preview": "What is the capital of Australia?",
      "error": null,
      "errorKind": null,
      "lastSyncedAt": 1764000000000
    }
  },
  "noteTypes": {},
  "decks": {},
  "metadataUpdatedAt": null
}
```

Notes on the fields:

- `files[path]` stores only the last sync time and size used for incremental skipping.
- `configRevision` changes when defaults change, which forces a reparse.
- `noteTypes` and `decks` cache Anki metadata. `metadataUpdatedAt` controls when the cache is refreshed.
- `cards[uuid]` is the record for that block.
- `hash` describes what is in the note now. `syncedHash` is what was last sent. When they differ, the card is modified, even though there is no stored `modified` status.
- `status` and `error` feed the widget and the report. `preview` is used by the orphan-cleanup display.

### A block that already has a UUID

1. The parser reads `sourceId`.
2. The matcher looks up `state.cards[sourceId]`. If the entry exists, even if it was last seen in a different file, the block is assigned to it. Hashes are not used for identity.
3. If the content changed, `hash !== syncedHash` and the planner schedules an update.
4. If the hash is unchanged, the card is skipped.

### A new block

1. The parser finds no UUID comment.
2. The plugin generates a fresh UUID.
3. The writer inserts the comment after the closing fence.
4. The file is parsed again so the new comment and line numbers are known.
5. The matcher sees a `sourceId` with no entry and assigns that UUID to a new card.
6. The planner creates the Anki note and stores its `noteId` under that UUID.

There is no lookup of old cards here. A block written before UUIDs existed, or a block whose comment was deleted, creates a new Anki note.

### Old blocks and Reset card index

Old notes are not migrated. A block without a UUID gets a fresh ID and a new note.

To start over deliberately, use **Reset card index** in settings. It clears `cards` and `files` from state, keeps settings and cached note types/decks, and leaves Anki untouched. The next sync creates new notes for blocks whose cards still exist in Anki; clean those up separately. **Embed card identifiers** only writes missing comments; it does not restore old mappings.

### Duplicate UUIDs

A UUID must identify exactly one block.

- Two blocks with the same UUID in one file: parse error, and the file does not sync.
- The same UUID in two live, indexed files: conflict, and neither block is written to Anki.
- A live file that is not parsed in a sync (including one that was never indexed) can hide a duplicate until **Sync vault** parses it.
- A UUID in a file with no state entry is treated as a new card. That is correct for a new ID, but if state was lost it can duplicate an existing note.

### Moves, deletions, and orphans

- A block moved to another file keeps its UUID. The state entry's `file` is updated. If the old file no longer contains that UUID, the card moved rather than disappeared.
- A UUID that still appears in another live file is a conflict, not a move.
- A deleted block leaves its card without a parsed block, so the card becomes an orphan.
- Deleting a file orphans its cards unless the UUIDs were moved first.
- Moves are explicit: the UUID appears in the new file and the state entry's `file` is updated.

### The inline widget

`src/sync/resolution.ts` finds the card at a given `lineStart` and prefers its `sourceId`.

- If the block has an ID and the state entry exists, the widget uses that entry.
- If the block is new and has no ID, the widget shows the parsed card. Syncing writes the ID first.
- If `getSectionInfo` cannot provide a line, the widget disables **Sync note** and **Open in Anki** rather than guessing a position.

## Planning

Planning lives in `src/sync/plan.ts`. It turns matches into a `SyncPlan` and runs these checks in order:

| Condition | Result |
| --- | --- |
| No state entry | create |
| Status is `needsReview` | skip, listed as needs review |
| `noteId` is null | create |
| `hash === syncedHash` | skip |
| Model differs from the stored entry | model error |
| Otherwise | update |

An update records:

- changed fields, by comparing current field hashes with `syncedFieldHashes` (`src/sync/diff.ts`),
- removed fields,
- whether tags changed,
- whether the deck changed.

Orphans and ambiguous matches pass through unchanged.

Planning uses the last synced values, not the previous parse. The current hash and `syncedHash` can differ without any field, tag, or deck change. The executor handles that case by updating its local hashes instead of sending an empty patch, which AnkiConnect rejects.

## Executing

The engine is in `src/sync/engine.ts`.

### Before the first card

1. Mark orphan IDs as `orphaned`.
2. Record model errors.
3. If there are creates or updates, ensure an AnkiConnect session.
4. Make sure every referenced deck exists.

If the session or deck step fails, the error is recorded per card and the sync still produces a report. One bad deck does not throw away the whole run.

### Creates

Creates are grouped by `(model, deck)` and sent 50 at a time through `notes.createMany`. `src/sync/anki-adapter.ts` applies the duplicate policy from the **Allow duplicate notes** setting.

For each result in the batch:

- Success stores `noteId`, `cardIds`, `syncedHash`, `syncedFieldHashes`, `syncedTags`, and `lastSyncedAt`, and sets the status to `synced`.
- An item error marks that card as `error`.

State is saved after each batch.

### Updates

Updates run through a bounded worker pool (`src/utils/pool.ts`), four at a time by default. The **Concurrency** setting accepts 1 to 8.

For each update:

1. Build a field patch from the changed field hashes.
2. Add tags if they changed.
3. If there is no field or tag work:
   - If the deck changed, call `cards.move`.
   - Otherwise update local hashes and tags without calling Anki.
4. Otherwise call `notes.update`.
5. If the deck changed, move the note's cards.
6. On success, store the new synced hashes and tags and set the status to `synced`.

### Failures during execution

- `notFound` from `notes.update`: if **Recreate notes deleted in Anki** is on, create a new note and update the index. Review history for the old note is gone.
- `editorConflict`: mark the card `error`.
- `unknownOutcome`: mark the card `needsReview`. Normal syncs do not retry it; the report offers a retry that may duplicate the note.
- Any other error: mark the card `error` with an error kind.

### Field HTML

The parser keeps the source fields as Markdown and compiled cloze. Before writing to Anki, `sync-service` calls `attachAnkiFields`, which renders each field with Obsidian's `MarkdownRenderer` and stores the HTML in `card.ankiFields`.

- Hashing and identity use the source fields.
- Anki receives `ankiFields` when they exist.
- The widget displays the source fields.

### Saving state

After execution:

- File entries (`mtime`, `size`) are updated only after the plan has executed.
- Missing UUID comments were already written and the file reparsed before planning.
- Files that no longer exist are removed from state.
- `configRevision` is synchronized.
- `data.json` is saved and status listeners are notified.

If execution fails before this point, the file index is not advanced, so the next sync retries the file.

## The report

`src/obsidian/sync-service.ts` keeps `lastResult`, `lastDurationMs`, and a `SyncProgress` store. A command sync opens the progress dialog, then the report; **Show last sync report** reopens the stored report. `src/sync/report-view.ts` turns the result and card state into a view model, and the report shows:

- a clean summary with created, updated, unchanged, and failed counts,
- an attention list grouped by cause (connection, validation, conflict, note-type change, unsupported capability, unknown outcome, ambiguous),
- per-card **Retry**, **Retry anyway**, **Edit card**, **Open Anki**, and **Open note** actions as appropriate,
- a per-card details list, capped at 50 rows.

If the sync throws before producing a result, the failure dialog shows either the Anki-offline recovery steps or the raw error. Retrying from the dialog is run-scoped: it only re-syncs the failed cards' files. The **Retry failed cards** command remains vault-wide.

## Examples

### Add a new Basic card

1. No UUID comment is found.
2. The plugin generates `U1` and writes `<!-- anki-card: U1 -->`.
3. The file is reparsed with `sourceId = U1`.
4. The planner says create, and the executor calls `notes.createMany`.
5. State stores `U1 → noteId N1` and `syncedHash H1`.

### Edit the Back field

The existing UUID is read and its state entry is found directly. `hash` is now `H2` while `syncedHash` is `H1`, so the planner schedules an update. The executor sends `notes.update` with only the changed field, then stores `H2` as the new `syncedHash`.

### Insert a card above an existing one

The existing card keeps its UUID. The new block has none, gets a new UUID, and is written and reparsed. Only the new note is created.

### Reorder cards

Each block carries its own UUID, so file order does not affect identity. No Anki writes are needed.

### Rename or move the file

The Obsidian `rename` event updates state paths. If that event is missed, the next scan finds `U1` in the new file and updates its state entry. If the block has no UUID yet, it gets a fresh ID and a new note; old mappings are not reused.

### Delete a block

Its UUID disappears from the file, so its state entry has no parsed block and becomes an orphan. The Anki note is left alone until **Clean up orphaned Anki notes** is confirmed.

### Change the note type

The UUID still points at the old entry, and `card.model !== entry.model` produces a model error. Nothing is written. Anki cannot change a note type in place, so delete the Anki note or the block and sync again.

### Duplicate a block without changing its UUID

Two parsed cards share one UUID, so the file is rejected before planning. Remove or change one comment, or delete one block.

### A write times out

A write may have reached Anki before the timeout. The card becomes `needsReview`, normal syncs skip it, and the report offers a retry that may duplicate the note.

## Where the code lives

### Entry point and shared types

| File | Responsibility |
| --- | --- |
| `src/main.ts` | Plugin lifecycle: settings and state, `SyncService`, settings tab, commands, the `anki` code-block processor, the rename listener. |
| `src/settings.ts` | Settings shape, defaults, normalization, tag parsing. |
| `src/types.ts` | `ParsedCard`, `CardEntry`, `FileEntry`, `PersistedState`, statuses, error kinds. |
| `src/svelte.d.ts` | Type declaration for `.svelte` imports. |

### Parser

| File | Responsibility |
| --- | --- |
| `src/parser/parse-note.ts` | Frontmatter, fences, UUID comments, YAML, model/deck/tag resolution, validation, cloze compilation, hashing. |
| `src/parser/card-id.ts` | UUID syntax and the `<!-- anki-card: ... -->` comment. |
| `src/parser/block-edit.ts` | Updates field values in a YAML block body and replaces a validated block body. |
| `src/parser/cloze.ts` | Single-brace cloze compiler: groups, hints, escapes, math and code protection. |
| `src/parser/math.ts` | Extracts `$`/`$$` math from note fields and converts it to Anki's `\(...\)`/`\[...\]` syntax. |
| `src/parser/validate.ts` | Note-type metadata, tag normalization, scalar conversion, cloze field lookup. |

### Sync core

| File | Responsibility |
| --- | --- |
| `src/sync/hash.ts` | Canonical card hash and per-field hashes. |
| `src/sync/state.ts` | Creates empty state and repairs a corrupt `data.json`. |
| `src/sync/matcher.ts` | UUID lookup, duplicate conflicts, moves, and orphans. |
| `src/sync/uuid-insert.ts` | Pure insertion of UUID comments after closing fences. |
| `src/sync/resolution.ts` | Finds the card at a line for the widget. |
| `src/sync/diff.ts` | Field and tag diffing against the last sync. |
| `src/sync/plan.ts` | Classifies each match as create, update, skip, model error, or needs review. |
| `src/sync/engine.ts` | Runs a plan: batching, worker pool, patches, moves, recreate, errors, state. |
| `src/sync/anki-adapter.ts` | Narrows `AnkiClient` to the engine's `SyncAnki` interface and applies duplicate/deck settings. |
| `src/sync/retry.ts` | Finds files with retryable card errors. |
| `src/sync/report.ts` | Formats counts and errors for Notices and reports. |

### AnkiConnect

| File | Responsibility |
| --- | --- |
| `src/anki/types.ts` | Wire-level API types. |
| `src/anki/errors.ts` | `AnkiConnectError` and JSON-RPC error mapping. |
| `src/anki/client.ts` | Transport, request IDs, auth, sessions, timeouts, retries, the `api.describe` v1 gate, CRUD, operation polling. |
| `src/anki/metadata.ts` | Refreshes note-type and deck caches and derives the cloze field. |

### Obsidian integration

| File | Responsibility |
| --- | --- |
| `src/obsidian/source.ts` | Chooses the editor buffer or disk content. |
| `src/obsidian/sync-service.ts` | Orchestration: metadata, file selection, parse, fresh-ID assignment, match, plan, HTML fields, execute, persist, report, reset. |
| `src/obsidian/uuid-writer.ts` | Inserts UUID comments. |
| `src/obsidian/card-renderer.ts` | Renders Markdown to an element or HTML. |
| `src/obsidian/card-editor-modal.ts` | Hosts the split/focus field editor with a live whole-card preview and a dirty-close guard. |
| `src/obsidian/block-writer.ts` | Writes a validated card block body through the open editor or `vault.process`. |
| `src/obsidian/orphan-cleanup.ts` | Lists orphaned notes, confirms deletion, deletes by note ID. |
| `src/obsidian/report-modal.ts` | Sync report, failure, and orphan-cleanup modals. |
| `src/obsidian/sync-progress-modal.ts` | Hosts the running-sync progress dialog. |
| `src/obsidian/reset-modal.ts` | Confirmation for **Reset card index**. |
| `src/obsidian/settings-tab.ts` | Declarative settings definitions and persistence. |
| `src/obsidian/commands.ts` | Commands and ribbon icon. |

### Svelte UI

| File | Responsibility |
| --- | --- |
| `src/ui/CardWidget.svelte` | Inline card: status rail, tags, basic/cloze reveal, inline retry, compact row. |
| `src/ui/CardWidgetChild.ts` | Mounts the widget and keeps status, compact, note ID, timestamp, and error stores current. |
| `src/ui/register-card-processor.ts` | Registers the `anki` processor, resolves the block snapshot, mounts the widget. |
| `src/ui/cloze-display.ts` | Turns `{{cN::...}}` text into display segments. |
| `src/ui/cloze-render.ts` | Builds tokenized cloze Markdown; `cloze-dom.ts` paints blanks and answers. |
| `src/ui/editor/CardEditor.svelte` | Split/focus editor with dirty guard, validation, and live card preview. |
| `src/ui/editor/editor-model.ts` | Pure dirty and cloze validation helpers. |
| `src/ui/report/SyncReport.svelte` | Clean and grouped-attention result dialog. |
| `src/ui/report/SyncFailure.svelte` | Offline/generic sync failure dialog. |
| `src/ui/progress/SyncProgress.svelte` | Running-sync progress dialog. |
| `src/ui/common/Icon.svelte` | Inline icon set. |

### Utilities and scripts

| File | Responsibility |
| --- | --- |
| `src/utils/errors.ts` | `messageOf(error)`. |
| `src/utils/guards.ts` | `isRecord`. |
| `src/utils/pool.ts` | Bounded worker pool. |
| `scripts/check-read-only.ts` | Rejects vault and editor write APIs outside the allowlisted `uuid-writer.ts`. Run it with `bun run check:read-only`. |

### Tests

Tests mirror the modules. `tests/parser/` covers UUID comments, cloze, math conversion, and note parsing. The top-level tests cover hashing, state, settings, source selection, matching, resolution, planning, execution, UUID insertion, retry selection, reporting, cloze display, the Anki client, metadata, coverage, and the read-only guard.

Run them with `bun run test`.

### Project files and docs

| File | Purpose |
| --- | --- |
| `package.json` | Bun scripts: build, dev, test, check, lint, check:read-only, bump. |
| `esbuild.config.mjs` | Bundles `src/main.ts` into `main.js`, including Svelte and CSS. |
| `manifest.json` / `versions.json` | Plugin metadata and minimum Obsidian versions. |
| `version-bump.ts` | Bumps package, manifest, and versions, then creates the tag. |
| `.github/workflows/` | Lint, build, test, svelte-check, read-only check, release. |
| `README.md` | Setup, syntax, behavior, limitations. |
| `docs/syntax.md` | Detailed card syntax. |
| `docs/ANKICONNECT_API_V1.md` | API reference used by the client. |
| `AGENTS.md` | Contributor and agent guidance. |

## Statuses

Stored statuses:

- `new`: no Anki note yet.
- `synced`: the last sync succeeded.
- `error`: a retryable or terminal failure.
- `needsReview`: the write outcome is unknown, so the card is not retried automatically.
- `orphaned`: the block disappeared; the note was not deleted.

`modified` is not stored. The widget computes it from the current and synced hashes:

```text
noteId exists and current hash ≠ synced hash → modified
```

## When something goes wrong

| Situation | What the plugin does | What you can do |
| --- | --- | --- |
| A block has a parse or validation error | Stops the whole file, leaves the file index untouched, reports the error | Fix the block and sync again |
| A block's model changes | Reports a model error and writes nothing | Delete the Anki note or the block, then sync |
| An Anki note was deleted | `notes.update` returns `notFound`, and a new note is created when **Recreate notes deleted in Anki** is on | Leave the setting on to recover the note, or turn it off to handle deletions yourself |
| A write timed out | Marks the card `needsReview` and skips it on normal syncs | Use **Retry anyway** in the report, accepting a possible duplicate |
| A UUID is duplicated | Reports the conflict and writes nothing for that UUID | Fix the comments or delete one block |
| A UUID comment cannot be written | Aborts that file before any Anki create or update | Fix the permission or the file, then retry; written comments are idempotent |
| `data.json` was lost | UUIDs still identify blocks, but note IDs are gone | Restore a backup; otherwise expect duplicates |

## Debugging

1. Check the block itself: valid model, deck, fields, and frontmatter.
2. Check the inline card header: does it show the model and deck you expect?
3. Run **Test Anki connection**. It should report AnkiConnect v1.
4. Open the sync report. Errors are grouped by cause; needs-review cards show the duplicate warning.
5. Turn on **Debug logging** to log requests and transport errors with `[obsidian-to-anki]`.
6. Inspect `data.json`: `files[path].mtime/size`, plus `cards[id].model`, `noteId`, and `status`.
7. Use **Reset card index** rather than deleting `data.json`; it keeps settings but still means new Anki notes.
8. Use a scratch vault and deck for experiments.

## Limits

- Desktop only, since AnkiConnect runs locally.
- One-way push. Edits made in Anki are ignored.
- No media upload.
- No automatic sync. You run a command or press the widget button.
- No two-way deletion or scheduling sync.
- State is local. Losing `data.json` can cause duplicates.
- UUIDs are stored in the note, not in Anki, so state loss can still break the link.
- External formatters or manual editing can remove a UUID comment. The next sync writes a fresh one and creates a new Anki note; the old note is left behind.
- Upgrading from a pre-UUID state leaves old cards orphaned on the first sync, so orphan cleanup may offer their notes for deletion.
- Report rows use the UUID from the comment, so you can search for it in your notes.
- The plugin writes UUID comments and explicit **Edit** saves only. It never changes decks, models, or frontmatter.

## Reset and old notes

There is no legacy hash matcher. A block without a UUID gets a fresh one and a new Anki note; an old mapping is never reused.

**Reset card index** in settings clears the cards and files index with a confirmation dialog. Settings, cached note types, and decks stay. Existing Anki notes are not deleted, so resetting and resyncing duplicates them until you clean up Anki manually.

See [the simplification plan](superpowers/plans/2026-11-28-post-uuid-simplification.md) and [design](superpowers/specs/2026-11-28-post-uuid-simplification-design.md).
