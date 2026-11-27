# Obsidian → Anki: one-way card sync with inline card UI

**Status:** Draft for approval
**Date:** 2026-11-28
**Repository:** `obsidian-to-anki`
**Working plugin name:** Obsidian to Anki

---

## 1. Intent

Build an Obsidian community plugin that lets a note contain individual flashcard blocks. Each block renders as an interactive Svelte card inside the note, in both Live Preview and Reading view. A command pushes the cards to Anki through AnkiConnect API v1.

The three things this plugin should do better than the existing Obsidian/Anki plugins:

1. **Inline card UI.** A card block is a first-class UI element, not escaped text or a link to an external preview.
2. **Modern AnkiConnect usage.** JSON-RPC 2.0 over `/api/v1`, with typed methods, explicit sessions, operation polling, and structured errors.
3. **Fast, incremental syncing.** The plugin never re-scans the whole vault on every sync, never reads the Anki collection to decide what changed, and parallelizes the writes it does make.

Obsidian is the source of truth. The plugin reads Markdown and writes only to Anki. It must never modify a vault file.

---

## 2. Goals, non-goals, and anti-goals

### Goals

- Render one card per fenced `anki` block as one Svelte UI element.
- Support normal (front/back) note types and cloze note types.
- Sync cards to Anki through AnkiConnect API v1.
- Update the same Anki note when the block's content changes, without the user authoring IDs.
- Skip unchanged files and unchanged cards.
- Push independent Anki writes in parallel with a bounded concurrency.
- Give clear per-card and per-run status: new, modified, synced, error, orphaned.
- Keep the design small enough to ship as an MVP, with media support deliberately deferred.

### Non-goals for the MVP

- Two-way sync. Edits or deletions made in Anki do not flow back to Obsidian.
- Reviewing cards, scheduling, statistics, or study UI.
- AnkiWeb sync. The plugin talks to the local AnkiConnect add-on only.
- Images, audio, PDFs, and other media uploads.
- Markdown-to-Anki conversion for complex Obsidian embeds.
- Mobile support. AnkiConnect listens on the desktop; `isDesktopOnly` is `true`.
- Auto-sync on file save. Sync is always explicit.
- Legacy AnkiConnect (`/` with `action`/`version`). API v1 only.

### Anti-goals

- Writing to the vault. No generated IDs in notes, no metadata injected into notes, no editor commands that modify source.
- Deleting or rewriting Anki notes unless the user explicitly asks to clean up orphans.
- Hidden telemetry, remote logging, or any network request other than the configured AnkiConnect endpoint.
- Guessing when identity is ambiguous. A wrong guess must not silently rewrite a different card.

---

## 3. Constraints and settled decisions

| Decision | Value |
| --- | --- |
| Language/tooling | TypeScript, Bun, esbuild, Svelte 5, `esbuild-svelte`, `svelte-check` |
| Obsidian target | Desktop only (`isDesktopOnly: true`) |
| AnkiConnect API | API v1 only, endpoint `/api/v1`, JSON-RPC 2.0, named params |
| Anki | 2.1.15+ per the API spec; verified at runtime through `api.describe` |
| Source of truth | Obsidian; one-way push to Anki |
| Vault writes | Never |
| Card identity | Internal, plugin-generated; no author-written IDs |
| Block shape | One fenced `anki` block per card |
| Frontmatter | Optional note-level `anki` defaults |
| Sync trigger | Explicit commands/buttons only; no debounced save sync |
| Content | Text and basic Markdown formatting; LaTeX passed through as text |
| Media | Deferred; reported as unsupported |
| Block removal | Anki note is left alone; separate explicit orphan cleanup |
| Concurrency | Bounded worker pool, default 4 |
| State | Local plugin state, versioned |

---

## 4. Approaches considered

### A. One fenced block per card, rendered by a code-block processor — chosen

The source contains one `anki` fenced block per card. A note-level `anki` frontmatter object supplies defaults. `registerMarkdownCodeBlockProcessor` parses the block and mounts a Svelte component into the element. Clicking into the block reveals the source, exactly like Mermaid.

**Why chosen:** one block maps to one card, one Svelte element, and one sync unit. It is the easiest to parse, diff, render, and report errors on. It matches the requested "card 1, card 2 between prose" layout. The code-block processor works in Live Preview and Reading view.

**Trade-off:** metadata may be repeated unless frontmatter defaults are used. Rich Markdown is inside a code fence, so the plugin, not Obsidian, renders it.

### B. One block per note containing many cards

A single `anki` block holds a list of cards and renders a stack. Fewer fences and shared metadata, but cards cannot be placed between arbitrary prose, a single malformed card breaks the whole block, and sync granularity is worse.

### C. Callout-based cards

`> [!anki]` callouts contain native Markdown. This gives native images and math, but replacing callouts with Svelte in Live Preview is less stable, field extraction from callouts is ambiguous, and it fights Obsidian's callout rendering. Rejected for the MVP.

### Rendering alternatives

- **Code-block processor (chosen):** stable, documented, works in both views.
- **CodeMirror decoration widget:** keeps the source editable beside the widget, but requires undocumented HyperMD/CM6 tree handling and is fragile. Revisit after MVP.

---

## 5. System overview

```text
Obsidian note (.md)
  │  read only
  ▼
Card parser ──► Card model ──► Identity/matcher ──► Sync engine
  │                                                     │
  │                                                     ▼
  └──► Svelte card UI                         AnkiConnect client
                                                  │  JSON-RPC 2.0
                                                  ▼
                                         http://127.0.0.1:8765/api/v1
                                                  │
                                                  ▼
                                                 Anki
```

Components:

- **Parser** — reads `anki` blocks and frontmatter into `ParsedCard` objects. Pure, no I/O.
- **Identity/matcher** — assigns and preserves internal IDs using content hashes and per-file sequence matching.
- **Index store** — persists card identity, note IDs, hashes, and statuses.
- **Sync engine** — computes the minimal create/update plan and executes it with bounded parallelism.
- **AnkiConnect client** — JSON-RPC transport, sessions, auth, errors, retries, operations.
- **Inline UI** — Svelte card component mounted per block.
- **Settings/commands** — connection, defaults, sync commands, orphan cleanup, report.

---

## 6. Card syntax

### 6.1 Fence

Canonical fence language: `anki`.

````markdown
```anki
Front: 猫
Back: cat
```
````

The block body is parsed with Obsidian's `parseYaml`. Unknown top-level keys are treated as note fields; reserved keys are `deck`, `model`, and `tags`.

### 6.2 Note-level defaults

Optional YAML frontmatter:

```yaml
---
anki:
    deck: Languages::Japanese
    model: Basic
    tags: [jp, chapter-1]
---
```

Each block inherits these values. A block can override `deck` and `model`. Tags are merged as a union with the note-level tags. If no deck or model is set anywhere, the plugin settings defaults apply.

### 6.3 Basic card

````markdown
```anki
Front: 猫
Back: cat
```
````

### 6.4 Cloze card

```anki
Text: The capital of Australia is {Canberra}.
```

The model must resolve to an Anki note type whose `kind` is `cloze`. Stock Anki Cloze models have `Text` and `Back Extra`; only the cloze field (`Text`) needs to be supplied, and omitted fields default to empty.

Anki's native field syntax is `{{c1::Canberra}}` (double braces, `cN` group prefix). The plugin compiles the friendlier single-brace shorthand into that syntax before validation, hashing, and sync.

### 6.4.1 Cloze shorthand

- `{Canberra}` → `{{c1::Canberra}}`
- `{Canberra|city}` → `{{c1::Canberra::city}}`
- `{2:Paris}` → `{{c2::Paris}}`
- `{2:Paris|city}` → `{{c2::Paris::city}}`
- `{{c1::Canberra}}` → passed through unchanged

Rules:

- **Auto-numbering.** A shorthand without a group number gets the smallest positive group number not already reserved or used, in left-to-right order. `{Canberra}` and `{1913}` in one field become `c1` and `c2`.
- **Explicit groups.** `{N:answer}` uses group `N`. Repeated `{1:...}` markers put multiple deletions on the same card, matching Anki's behavior.
- **Hints.** The first unescaped `|` separates the answer from the hint. The hint is compiled to Anki's `::hint` suffix.
- **Auto-numbering and explicit groups together.** Explicit groups are reserved first. If a field contains `{2:Paris}` and two auto markers, the auto markers become `c1` and `c3`.
- **Escaping.** `\{` and `\}` produce literal braces; `\|` produces a literal pipe. A literal backslash before a brace is written `\\{` when needed.
- **Protected regions.** Shorthand is not compiled inside math (`$...$`, `$$...$$`, `\(...\)`, `\[...\]`), inline code, or fenced code. This keeps LaTeX like `\frac{1}{2}` and code samples intact. Anki-native `{{cN::...}}` sequences are detected and passed through unchanged.
- **Nested shorthand is unsupported in the MVP.** Nested braces render a validation error rather than guessing at Anki's nested-cloze behavior.
- **No markers after compilation** is a validation error for a cloze model.

The compiled field text is what the plugin validates, hashes, and sends to Anki. The raw shorthand remains only in the Obsidian source and UI.

Examples:

```anki
Text: The capital of Australia is {Canberra}.

Text: {Canberra} was founded in {1913}.

Text: The {1:capital|city} of {2:Australia} is {1:Canberra}.
```

The last example compiles to:

```text
The {{c1::capital::city}} of {{c2::Australia}} is {{c1::Canberra}}.
```

### 6.5 Multiline fields

YAML block scalars:

````markdown
```anki
Front: |
    What is the capital of France?
Back: |
    **Paris**

    It is the largest city in France.
```
````

### 6.6 Per-block overrides

````markdown
```anki
deck: Languages::Japanese::Verbs
tags: [verbs, n5]
Front: 食べる
Back: to eat
```
````

### 6.7 Grammar and validation rules

- The block must parse to a YAML mapping.
- `deck` and `model` must be non-empty strings.
- `tags` may be a list of strings or a comma-separated string; tags are trimmed, `#` prefixes are stripped, empty tags are dropped, and tags containing spaces are rejected.
- Every other top-level key is a field name. Field names must match the resolved Anki note type's fields exactly, case-sensitive.
- All fields of the model are addressable, but only fields supplied in the block are required to be present. Missing fields are treated as empty strings and included in the effective field set. This makes updates deterministic without forcing cloze blocks to supply unused fields such as `Back Extra`.
- Field values must be scalars. Block scalars are strings. Numbers and booleans are stringified. Nested maps/lists are an error.
- For a cloze model, the cloze field is the field referenced by `{{cloze:<Field>}}` in the model's templates. If no template reference is available, fall back to a field named `Text`, then to the first field. After shorthand compilation (6.4.1), the field must contain at least one `{{cN::...}}` marker.
- A block with a parse/validation error renders an error card with the message and does not sync. Parse errors in a file disable orphan detection for that file, so a temporary syntax error cannot mark cards as deleted.

The parser records source line information from the code-block context so the UI and error messages can point at the block.

### 6.8 Why YAML

`parseYaml` is already part of Obsidian, supports multiline values cleanly, handles arbitrary field names, and is familiar from frontmatter. It avoids inventing a custom escaping grammar for field values that may contain `:`, `#`, or Markdown.

---

## 7. Inline card UI

### 7.1 Mounting

`registerMarkdownCodeBlockProcessor('anki', handler)` receives the block source, the target element, and the context. The handler:

1. Parses the block.
2. Creates a `MarkdownRenderChild` subclass that mounts a Svelte 5 component with `mount()`.
3. Registers that child with the context so Obsidian unmounts it when the block is destroyed.
4. Subscribes the widget to plugin status changes.

The widget is unmounted with `unmount()` in the render child's `onunload`.

### 7.2 Layout

Each widget is intentionally simple for the MVP:

```text
┌──────────────────────────────────────────────┐
│ Basic · Languages::Japanese     ● New        │
│ tags: jp, chapter-1                          │
├──────────────────────────────────────────────┤
│ 猫                                           │
│                                              │
│              [ Show answer ]                 │
├──────────────────────────────────────────────┤
│ cat                                          │
└──────────────────────────────────────────────┘
│ [Sync card] [Open in Anki]                   │
```

- **Normal note type:** the first field is the front; all remaining fields are the answer. "Show answer" toggles the answer section.
- **Cloze note type:** the cloze field is shown with the cloze answers hidden as `[...]` (or `[hint]` when a hint is present); "Show answer" reveals them highlighted. Native `{{cN::...}}` and shorthand `{answer}` markers are both rendered.
- **Header:** note type, deck, tags, and a status pill.
- **Footer:** "Sync card", "Open in Anki" (opens the Anki browser using the note's search query through `browser.open`), and an inline error message when present.
- **Statuses:** `new`, `modified`, `synced`, `error`, `needsReview`, `orphaned`, and the widget-only `unvalidated` state (metadata not loaded).
- The widget never offers an edit action. Editing happens by clicking into the block and editing the source.

### 7.3 Field rendering

The UI renders fields through Obsidian's `MarkdownRenderer.render`, with the note's source path, so Markdown formatting and math render as they do elsewhere in Obsidian. This is presentation only; it does not modify the note. Media may render in the UI even though it is not uploaded to Anki; an "unsupported media in sync" warning is shown on the card.

### 7.4 Card resolution and status refresh

Position alone is never trusted for identity because a stored position can be stale after an insert or reorder. A `CardResolutionService` owns the current parse/match result for each open file:

- The widget asks the service to resolve `(sourcePath, lineStart, currentHash)`.
- If the file's cached parse is stale, the service re-parses and re-runs the per-file matcher first.
- The result is `{ card, confidence: 'exact' | 'inferred' | 'none' }`.
  - `exact`: the block hash matched an existing card.
  - `inferred`: the matcher paired it through sequence/gap matching.
  - `none`: no safe match; show `unmatched` and do not offer a write action.
- The widget may display the resolved internal ID, but it never stores or submits it as an identity.

The **Sync card** action calls the same service and then syncs only the resolved card. If resolution is `none` or ambiguous, no Anki write occurs; the report explains why and offers "Sync this file" instead.

- Before its first sync the widget shows `new`.
- After a sync, the plugin emits an update event; mounted widgets re-run resolution for their file.
- No polling intervals are needed.

### 7.5 Styling

- Svelte-scoped styles are compiled with `css: 'injected'`.
- Shared/global styles live in `styles.css` so the plugin can ship all required release artifacts.
- The UI is deliberately plain; visual polish belongs to a later worktree.

---

## 8. Identity and change detection

### 8.1 The problem

The plugin cannot write an ID into the note, and AnkiConnect v1 notes have no GUID. The plugin must maintain the link between a Markdown block and an Anki note itself, and keep that link stable while the user edits, inserts, reorders, moves, and deletes blocks.

### 8.2 Internal IDs

- On first sighting, each card receives an internal ID from `crypto.randomUUID()`.
- This ID is never written to the note. It exists only in plugin state.
- The ID is the key for note IDs, hashes, statuses, and error records.

### 8.3 State schema

```ts
interface PersistedState {
    version: 1;
    configRevision: number;
    files: Record<string, FileEntry>;
    cards: Record<string, CardEntry>;
    noteTypes: Record<string, CachedNoteType>;
    decks: Record<string, CachedDeck>;
    metadataUpdatedAt: number | null;
}

interface CachedNoteType {
    id: string;
    name: string;
    kind: 'normal' | 'cloze';
    /** Field names in template order. */
    fields: string[];
    /** Field referenced by {{cloze:Field}} in any template, if the model is cloze. */
    clozeField: string | null;
}

interface CachedDeck {
    id: string;
    name: string;
    kind: 'normal' | 'filtered';
}

interface FileEntry {
    path: string;
    mtime: number;
    size: number;
    /** Ordered card IDs as last parsed. */
    order: string[];
    /** Hash of each card, parallel to order. */
    hashes: string[];
}

interface CardEntry {
    id: string;
    file: string;
    noteId: string | null;
    cardIds: string[];
    model: string;
    deck: string;
    tags: string[];
    /** Current content hash, refreshed on every parse. */
    hash: string;
    /** Content hash at the last successful sync. */
    syncedHash: string | null;
    /** Per-field hashes at the last successful sync. */
    syncedFieldHashes: Record<string, string>;
    /** Tags at the last successful sync. */
    syncedTags: string[];
    status: 'new' | 'modified' | 'synced' | 'error' | 'needsReview' | 'orphaned';
    error: string | null;
    errorKind:
        | 'validation'
        | 'connection'
        | 'conflict'
        | 'unknownOutcome'
        | 'modelChange'
        | 'unsupported'
        | null;
    lastSyncedAt: number | null;
    /** First ~160 chars of the first field, used only for fuzzy match tie-breaking. */
    preview: string;
}

interface PersistedSettings {
    endpoint: string;
    apiKey: string;
    defaultDeck: string;
    defaultModel: string;
    defaultTags: string[];
    createMissingDecks: boolean;
    allowDuplicates: boolean;
    concurrency: number;
    debugLogging: boolean;
    configRevision: number;
}
```

Settings and state are separate keys in `data.json` through `loadData`/`saveData`. The index is small (hashes and metadata, not full card bodies). If it grows beyond a reasonable size, a later revision can move it to a sidecar file; that is not an MVP concern.

### 8.4 Content hash

`hash = SHA-256(canonicalJson({ model, deck, tags: sortedTags, fields: sortedFields }))`

- Tags are trimmed, deduplicated, and sorted before hashing.
- Field names are sorted; values are normalized for line endings only.
- The hash deliberately excludes source position, file path, and note ID.
- Web Crypto (`crypto.subtle.digest`) is available in Obsidian's Electron runtime.

### 8.5 Per-file matching algorithm

When a file is parsed, the new card list is compared with the previous `FileEntry`:

1. **Exact hash matches first.** For each new card, find an unmatched old card with the same hash. Prefer the same relative position. This handles moves and reorders inside the file, and recovers most cases where cards were rearranged.
2. **LCS anchors.** Run a longest-common-subsequence pass over the old/new hash sequences for any exact matches not already paired, preserving order.
3. **Gap pairing.** For each unmatched gap between anchors:
    - If old and new gap lengths are equal, pair in order; treat each pair as an edit of the same card.
    - If lengths differ, pair the best-scoring candidates using the stored `preview` similarity; unmatched old cards become orphan candidates, unmatched new cards become new cards.
4. **Ambiguity is not guessed silently.** If a gap pairing is below the similarity threshold, create a new card and mark the old one orphaned, then report the ambiguity in the sync report.
5. **Missing-file pre-pass.** Before per-file matching, diff `state.files` against the current `vault.getMarkdownFiles()` list. Cards in paths that no longer exist become *orphan candidates* (not yet final orphans). This catches files moved or deleted outside Obsidian, where no vault event fired.
6. **Cross-file moves.** After per-file matching, an unmatched new card may claim an orphan candidate or a disappeared card from another file if its hash matches uniquely. On a successful transfer, move the `CardEntry` and its `FileEntry` to the new path instead of orphaning it. This handles external file moves and renamed files. It never steals a card that is still present in another file.
7. **File rename.** The vault `rename` event is a fast path that updates `FileEntry.path` and `CardEntry.file`. The missing-file pre-pass plus cross-file matching is the authoritative fallback, so a missed event cannot leave old entries attached forever.
8. **File delete.** After the cross-file pass, remaining cards from missing files become `orphaned`. Their Anki notes are not deleted.
9. **Duplicate content.** Multiple identical cards are paired in order; the matcher does not need to distinguish them semantically.

### 8.5.1 Orphan detection safety

A card may only move to `orphaned` when the file was parsed completely and every `anki` block in it validated. This holds for both "card removed" and "file deleted" cases.

If any block fails YAML parsing or field/deck/model validation, the file is marked `partial` for this run:

- Valid cards in the file still sync normally.
- The failed block is shown as an error card.
- **No card in that file is marked orphaned**, including cards that appear to be missing. A typo in one field must never be able to make an old Anki note appear deleted and eligible for cleanup.
- The previous entry for the failed block is left `unchanged`/`error` rather than orphaned; the next successful parse resolves it.

The algorithm is deliberately conservative. A false "new" creates a duplicate note; a false "same" would overwrite the wrong note. When forced to choose, prefer creating a new card and orphaning the old one, then surface the ambiguity.

### 8.6 State loss

If `data.json` is lost or reset, the plugin cannot reconstruct the card↔note mapping reliably because notes carry no ID. The next sync will create new Anki notes for existing cards. This is a documented limitation. Mitigations:

- Keep a versioned state file and write it after successful batches.
- Offer an export/backup of the index in a later release.
- Do not add hidden IDs or tags to Anki notes in the MVP; that is a possible later opt-in.

### 8.7 Anki metadata cache

Rendering and validation need the note type's `kind`, field order, and cloze field, plus deck existence. The cache lives in `PersistedState.noteTypes` and `PersistedState.decks`, refreshed:

- on **Test connection** and at the start of every sync;
- when a referenced model or deck is missing from the cache;
- when the cached metadata is older than five minutes during a manual sync.

On startup the plugin reads the cache and makes no network request. If the cache exists, widgets validate and render offline. If the cache is empty (fresh install, or state reset) and Anki is not reachable:

- the widget renders a best-effort preview using the block's field order and shows an `unvalidated` badge and a "Connect to Anki" hint;
- field-name and cloze-marker validation are deferred;
- the sync action is disabled with "Anki metadata not loaded";
- no `error` status is recorded, so a temporary connection failure cannot poison state or suppress orphan detection.

When a sync starts, metadata is refreshed before planning. If refresh fails, the sync aborts before any writes and the report explains why.

### 8.8 Dirty calculation and error lifecycle

After matching:

- `noteId === null` → `new`.
- `noteId !== null && hash !== syncedHash` → `modified`.
- `noteId !== null && hash === syncedHash` → `synced`.
- `orphaned` is set by the absence scan, not by a hash change.

Errors are explicit and retryable:

- A transient or validation failure sets `status: 'error'` with an `errorKind`.
- On every explicit sync, files containing `error` cards are re-parsed even if their mtime is unchanged, and non-`needsReview` errors are retried. This prevents a failed card from being stuck forever just because the file was not touched.
- If the card content changes, a validation or connection error is cleared and the card becomes `new`/`modified` for the next attempt. `modelChange` and `needsReview` are not cleared by a content change.
- `status: 'needsReview'` is reserved for writes whose outcome is unknown (for example, a create that timed out after the request may have reached Anki). It is durable: normal syncs do not retry it, even if the content changes. The report offers an explicit **Retry anyway (may duplicate)** action, and a later release can add search-based reconciliation. This is the only status that requires a human decision before another write.
- `errorKind: 'modelChange'` is not retried automatically; the user must delete the Anki note or the block, because `notes.update` cannot change a note type.

Settings changes that affect effective deck/model (for example, changing the default deck) invalidate the parse cache: a full reparse is performed so the new hash is computed. File mtime changes only trigger a reparse of that file.

---

## 9. Sync engine

### 9.1 Triggers

- **Sync current note** command and the widget's "Sync card" button.
- **Sync vault** command and ribbon icon.
- No file-save auto-sync and no debounced sync setting. This is a settled product decision.

### 9.2 Scan

`syncVault()`:

1. List Markdown files and diff them against the stored `files` map; missing paths become orphan candidates (see 8.5.5).
2. For each file, compare `stat.mtime` and `stat.size` with the stored `FileEntry`. Skip unchanged files unless the config revision changed, the file has no entry, the file contains an `error` card that is eligible for retry, or the file is the active editor file (its unsaved buffer may differ without changing mtime).
3. Read changed files through the **source provider** (see 9.2.1).
4. Parse all cards, resolve defaults, validate, and compute hashes.
5. Run the matcher, updating the state.
6. Compute the work plan.

`syncFile(path)` does the same for one file. The widget's **Sync card** action first re-runs the per-file matcher through the `CardResolutionService`, resolves the target block by source range, and then syncs only that card. It never bypasses the matcher.

### 9.2.1 Source provider and unsaved buffers

`vault.cachedRead` lags behind unsaved editor changes, and the inline widget sees the live buffer. Syncing disk content while the user sees different content would make the widget's hash wrong and could create duplicates.

The source provider therefore returns, for the active Markdown file, the editor buffer (`MarkdownView.editor.getValue()`) when a view exists, and `vault.cachedRead` otherwise. `editor.getValue()` is read-only and does not modify the note. The sync report notes when an unsaved buffer was used. If the user later discards the changes, the next explicit sync pushes the saved content again; no vault file is ever written by the plugin.

This applies to **Sync current note** and to **Sync vault** (the active file is read from its live buffer). Non-active files always use `cachedRead`.

### 9.3 Work plan

For every parsed card:

- **New:** needs `notes.create`, or inclusion in a `notes.createMany` batch.
- **Modified:** needs `notes.update` with changed fields and/or tags; optionally `cards.move` if the deck changed.
- **Synced:** no work.
- **Orphaned:** no work by default; listed for cleanup.
- **Error:** eligible for retry on an explicit sync unless `errorKind === 'modelChange'`; parse/validation errors are re-evaluated from the current block.
- **Needs review:** no work. The report offers an explicit, guarded retry for unknown-outcome writes.

### 9.4 Create

- Resolve the note type. The model must exist; the plugin does not create note types automatically.
- Ensure the deck exists. If not and `createMissingDecks` is true, call `decks.create`; otherwise fail that card.
- Group new cards by `(model, deck)`.
- Send `notes.createMany` batches of at most 50 cards (or a smaller limit when estimated body size approaches a safe fraction of the 16 MiB limit).
- Use `atomic: false` so one bad card does not block the rest.
- Use `duplicates: { allow: true }` for the MVP so an intentional duplicate in Anki does not block a push. The setting is exposed; a later release can add a stricter policy.
- Map each result item back to its local card by index. Record `noteId`, `cardIds`, `syncedHash`, `syncedFieldHashes`, `syncedTags`, and `syncedAt`.
- Item errors mark only that card as `error`; other items in the batch are unaffected.

### 9.5 Update

For each modified card with a `noteId`:

- Compute the field diff: compare current per-field hashes with `syncedFieldHashes`. Send only changed fields in the `notes.update` patch. The effective field set includes every model field, with omitted fields defaulting to `""`, so removing a field from the block clears it and changes its hash.
- If tags changed, include the full new tag list. Anki replaces the tag set on update, so the full set is required.
- If the deck changed, call `cards.move` for the stored `cardIds` (fetch them with `notes.get` if the index has none) after the note update.
- If the model changed, do not attempt a conversion. Mark the card as `error` with `errorKind: 'modelChange'` and "Model changes require deleting the Anki note or the block." `notes.update` cannot change a note type.
- On success, update `syncedHash`, `syncedFieldHashes`, `syncedTags`, `syncedAt`, and status.
- On `notFound`, the Anki note was deleted outside Obsidian. If `recreateMissing` is enabled (default true), create a new note with the current content and update the index; otherwise mark `error`. Recreating loses Anki review history and is logged. A recreate whose response is lost becomes `needsReview`.
- On `editorConflict`, mark the card `error` with an instruction to close the Anki editor.
- On `staleSession`, reacquire `collection.get` and retry once. On `busy`, retry with backoff (see 10.6).

### 9.6 Updates in parallel

- The sync engine uses a worker pool of size `concurrency` (default 4, maximum 8).
- Each worker processes one card: update note, then move cards if needed.
- Cards for the same Anki note are never processed concurrently.
- Creates are batched through `notes.createMany`; they are not fanned out as individual `notes.create` calls unless a batch item failed and needs an individual retry.
- The HTTP client itself caps concurrent requests to the same pool size.
- Progress is reported to the sync report and the widgets.

### 9.7 No remote reads in the normal path

A one-way push does not need to read the Anki collection to decide what changed:

- The index knows every note ID the plugin created.
- The content hash decides local changes.
- Anki-side edits are intentionally ignored.
- The only reads are connection/capability checks (`api.describe`, `collection.get`), deck/note-type caches, `notes.get` to recover card IDs for a deck move, and recovery reads after an error.

This is the core of the speed story: sync work is proportional to changed local cards, not to collection size.

### 9.8 Orphans and cleanup

- Removing a block leaves the Anki note untouched.
- The card is marked `orphaned` after a complete, fully validated parse confirms it is gone.
- A file with any parse or validation error is excluded from orphan detection (see 8.5.1).
- **Clean up orphaned notes** command:
  1. Lists orphaned cards with their deck/model/preview.
  2. Requires explicit confirmation.
  3. Deletes notes with `notes.delete` in batches.
  4. Removes the local entries on success.
- No automatic deletion, ever.

### 9.9 Persistence and crash safety

- The state is saved after each successful create batch and after each successful update (debounced into a short write queue to avoid serializing every card).
- The state write is serialized; concurrent syncs are prevented by a sync lock.
- A write that times out is not blindly retried: the API docs state that a request ID is not an idempotency key. The card is marked `needsReview` with `errorKind: 'unknownOutcome'` if a write response was lost. Normal syncs skip it until the user explicitly retries or reconciles it.
- A crash between a successful `notes.create` and the state write can produce a duplicate on the next sync. This is accepted for the MVP and documented.

### 9.10 Sync report

A modal/status view shows:

- Started/finished time, duration.
- Counts: scanned files, cards, created, updated, skipped, failed, orphaned, ambiguous, needs review.
- Per-card rows for failures and ambiguities, with file path and a link to open the note.
- "Clean up orphans" action when orphans exist.
- "Retry anyway (may duplicate)" for `needsReview` cards, with an explicit confirmation.

A short `Notice` summarizes the result for command-palette runs.

---

## 10. AnkiConnect client

### 10.1 Transport

- Endpoint from settings, default `http://127.0.0.1:8765/api/v1`.
- `POST` UTF-8 JSON with `Content-Type: application/json`.
- Envelope: `{ jsonrpc: '2.0', id, method, params }`.
- Named params only.
- Entity IDs are handled as decimal strings throughout the plugin; never converted to JS numbers.
- Use Obsidian's `requestUrl` with `throw: false` to bypass CORS and inspect HTTP status.
- Transport rejections: 401 (bad key), 403 (origin), 405 (non-POST), 413 (too large). JSON-RPC errors arrive with HTTP 200.

### 10.2 Authentication

- Optional API key; when set, send `Authorization: Bearer <key>`.
- The key is stored in plugin data, never logged, never sent anywhere except the configured endpoint.
- If the endpoint is not loopback, show a warning in settings.

### 10.3 Session handling

- On connect: `api.describe` (capabilities/version) and `collection.get` (session).
- Require `apiMajor === 1`; otherwise fail with a clear "AnkiConnect API v1 required" message. Cache the reported Anki version and supported methods for the connection test and debug display.
- Cache the `session` and pass it to collection-scoped methods.
- On `staleSession`, reacquire the session and retry the failed request once. Writes are safe to retry only when the API rejects them before execution; the client treats `staleSession` as a pre-execution rejection.
- On profile switch, invalidate the cache.

### 10.4 Errors

An `AnkiConnectError` carries `code`, `type` (from `error.data.type`), `message`, `retryable`, and the original `data`.

- Map error types to actionable messages: "Anki is not running", "collection is not open", "close the Anki editor", "deck not found", "session expired", "validation failed", etc.
- Never show raw stack traces in the UI; debug logging may include the envelope with the API key redacted.

### 10.5 Operations

- Methods that return an `OperationHandle` are polled via `operations.get` with a 250 ms initial delay, growing by 1.5× up to 2 s.
- Default timeout: 300 s; the timeout is a client choice and does not cancel server work.
- The MVP only uses operations for capabilities that require them (not in the normal create/update path).

### 10.6 Retries

- Read methods: retry on `retryable`, `busy`, `staleSession`, and transient network failures, up to 3 attempts with exponential backoff.
- Writes: retry on `busy`, `staleSession`, and `retryable` only when the server rejected the request before executing it. Do not retry a write after a timeout or connection reset; mark it `needsReview` with `errorKind: 'unknownOutcome'`.
- No automatic retry of `notes.create` after an ambiguous failure. A user-initiated **Retry anyway** is the only path, and it warns about duplicates.
- Ordinary errors are retried on the next explicit sync; `needsReview` is not.

### 10.7 Limits

- JSON-RPC batch maximum: 100 requests.
- Request body maximum: 16 MiB.
- Media file maximum: 64 MiB (not used in MVP).
- `notes.search` page maximum: 1,000 (not used in the normal path).
- These limits are read from `api.describe` where available and enforced with conservative defaults.

### 10.8 Typed methods

A thin typed wrapper exposes the methods used by the plugin: `describe`, `getCollection`, `listDecks`, `createDeck`, `listNoteTypes`, `getNoteType`, `createNotes`, `updateNote`, `getNote`, `moveCards`, `deleteNotes`, `openBrowser`, `getOperation`, `cancelOperation`. The wrapper returns typed results and throws typed errors.

---

## 11. Settings and commands

### 11.1 Settings tab

- **Connection**
  - Endpoint (default `http://127.0.0.1:8765/api/v1`).
  - API key (optional, password-style input).
  - **Test connection** button: calls `api.describe` and `collection.get`, shows Anki version and scheduler.
  - Warning when the endpoint is not loopback.
- **Defaults**
  - Default note type (dropdown from `noteTypes.list`, fallback text input).
  - Default deck (dropdown from `decks.list`, fallback text input).
  - Default tags.
  - Create missing decks (default on).
  - Allow duplicate notes (default on for the MVP; documented).
- **Sync**
  - Concurrency (1–8, default 4).
  - Recreate notes deleted in Anki (default on).
  - Debug logging (default off).
  - No auto-sync setting.
- **Maintenance**
  - Clean up orphaned notes.
  - Export/backup is out of scope for the MVP.

### 11.2 Commands

| ID | Name | Behavior |
| --- | --- | --- |
| `sync-current-note` | Sync current note | Re-parse and push cards in the active Markdown file |
| `sync-vault` | Sync vault | Incremental scan and push |
| `retry-failed-cards` | Retry failed cards | Re-parse and retry non-`needsReview` errors |
| `test-connection` | Test Anki connection | Call `api.describe` and `collection.get` |
| `cleanup-orphans` | Clean up orphaned Anki notes | List, confirm, delete |
| `show-sync-report` | Show last sync report | Reopen the report |

A ribbon icon triggers **Sync vault**. The widget has **Sync card** and **Open in Anki**.

---

## 12. Data flow details

### 12.1 Parse path

```text
vault.cachedRead(file) or active editor buffer
  → frontmatter defaults (metadata cache / parseYaml)
  → find ```anki blocks
  → parseYaml each block
  → resolve model/deck/tags
  → compile cloze shorthand in the cloze field (6.4.1)
  → validate fields against cached note type
  → ParsedCard { rawFields, fields (compiled), model, deck, tags, kind, lineStart, preview }
  → hash compiled fields
```

The parser is pure and testable without Obsidian, with `parseYaml` injected or mocked.

### 12.2 Widget path

```text
registerMarkdownCodeBlockProcessor('anki')
  → parse source
  → plugin.getCardStatus(sourcePath, lineStart, hash)
  → mount(CardWidget, { parsed, status, callbacks })
  → MarkdownRenderChild unload → unmount
```

### 12.3 Sync path

```text
syncVault/syncFile/syncCard
  → acquire lock
  → scan changed files
  → parse + match + update state
  → plan creates/updates
  → ensure session/decks
  → createMany batches
  → parallel update workers
  → persist state
  → emit progress/status events
  → show report/Notice
```

---

## 13. Read-only invariant

The plugin must never modify the vault. This is an architectural invariant, not a convention.

Forbidden anywhere in `src/`:

- `vault.modify`, `vault.process`, `vault.append`, `vault.create`, `vault.delete`
- `fileManager.processFrontMatter`, `fileManager.renameFile`
- `editor.replaceSelection`, `editor.replaceRange`, `editor.setValue`, or any editor transaction that changes content
- Direct adapter writes to Markdown files
- Commands that insert or update card blocks

Allowed reads:

- `vault.cachedRead`, `vault.read`, `vault.getMarkdownFiles`, `vault.adapter.stat`
- `MarkdownView.editor.getValue()` for the active file's unsaved buffer (read-only)
- Metadata cache/frontmatter reads
- `MarkdownRenderer.render` into detached/attached UI elements (presentation only)

Enforcement:

- A `bun run check:read-only` script scans `src/` for the forbidden API names and fails CI.
- Code review checklist for any new file system or editor call.
- No "insert card" command; a "Copy card snippet" command may write to the clipboard only.

---

## 14. Performance budget

Targets, measured on a desktop vault with ~1,000 cards:

- Second sync with no changes: under 500 ms of plugin work, no Anki writes.
- Editing one card in a 1,000-card vault: parse/hash one file, one Anki update.
- First sync of 1,000 new cards: dominated by Anki writes; creates batched 50 per request, updates pooled 4-wide.
- Startup: load state once; no network calls; no vault scan.
- Memory: state contains hashes/metadata, not full card bodies (except a 160-char preview).

Techniques:

- mtime/size skip per file.
- `vault.cachedRead`.
- Hash only parsed cards.
- No remote collection scan.
- Bounded parallelism.
- Persist state in a short queue, not per field.

---

## 15. Testing strategy

### Unit tests (Bun test)

- Parser: basic, cloze, multiline, overrides, defaults, tags normalization, missing fields, extra fields, non-scalar values, invalid YAML, duplicate keys.
- Hash: canonical ordering, tag sorting, line endings, stability.
- Matcher: edit, insert, delete, reorder, move between files, rename, duplicate content, ambiguous edit, parse-error file, validation-error file, missing file without a vault event.
- Error lifecycle: retry on next sync, content-change clears a validation error, `needsReview` survives reparse and requires explicit retry.
- Card resolution: "Sync card" after an insert above it updates the correct note; ambiguous resolution performs no write.
- Source provider: unsaved active buffer is used; non-active files use disk; discarding changes re-syncs saved content.
- Metadata cache: offline startup renders `unvalidated`; missing cache aborts sync without writes; cached model/deck metadata is reused.
- Cloze: stock Cloze accepts only `Text`; `Back Extra` is optional and defaults to empty; cloze field resolution via template.
- Cloze shorthand: auto-numbering, explicit groups, repeated groups, hints, `\{`/`\}`/`\|` escapes, math/code protection, native `{{cN::...}}` passthrough, nested-shorthand error.
- Update diff: changed fields only, cleared field, tag change, deck change, model change rejection.
- Read-only check script.

### Client tests

The client accepts an injected transport (`request(url, body, headers) → { status, body }`), so unit tests use a small in-memory fake rather than an HTTP server:

- JSON-RPC envelope and request IDs.
- Auth header.
- Session passing and stale-session retry.
- Error mapping by `error.data.type`.
- Batch limits and per-item errors.
- Write timeout not retried; unknown outcome becomes `needsReview`.
- Operation polling backoff.

No mock AnkiConnect server is built. Real-server behaviour is smoke-tested at the end against the installed v1 build.

### Component/build checks

- `svelte-check` for Svelte/TS types.
- `bun run build` for the bundle.
- `bun run lint`, `bun test`, `check:read-only`.

### Real-server verification environment

A v1-capable AnkiConnect is installed on the user's machine, but the implementing agent cannot reach or test it. The agreed verification split is:

- CI/local: parser, hash, matcher, state, sync planner, client transport via the injected fake, build, lint, `svelte-check`, read-only check.
- Final acceptance: a joint smoke test in a scratch vault against the installed v1 add-on. `api.describe` verifies `apiMajor === 1` and reports the Anki version/capabilities. Unsupported methods surface `unsupportedCapability` as a clear error.

### Manual acceptance

- Create a basic card, sync, edit, sync; one Anki note updates.
- Insert a card above, reorder, delete a block; identities behave as specified.
- Cloze card validation.
- Anki closed; error is clear.
- Anki editor open; editorConflict is clear.
- Orphan cleanup requires confirmation and deletes only selected notes.

---

## 16. TODO and milestones

### M0 — Foundation

- [ ] Add `svelte`, `esbuild-svelte`, `svelte-preprocess`, `svelte-check` to the Bun project.
- [ ] Configure esbuild for `.svelte` and `css: 'injected'`.
- [ ] Extend `tsconfig.json` for Svelte and `verbatimModuleSyntax`.
- [ ] Rename the sample plugin to `obsidian-to-anki` (manifest `id`, name, `isDesktopOnly: true`).
- [ ] Add `bun test`, `check:read-only`, and `svelte-check` scripts.
- [ ] Create the plugin skeleton: main, settings, types, commands.

### M1 — Parser and inline UI

- [ ] Implement frontmatter default extraction.
- [ ] Implement the `anki` block parser with schema validation.
- [ ] Implement the cloze shorthand compiler and its escaping rules.
- [ ] Implement hashing.
- [ ] Implement the code-block processor and Svelte card component.
- [ ] Render basic and cloze cards, reveal answer, status pill, error card.
- [ ] Add parser fixtures and tests.

### M2 — AnkiConnect client

- [ ] Implement the JSON-RPC client over `requestUrl`.
- [ ] Implement auth, session cache, typed errors, timeouts.
- [ ] Implement `api.describe`, `collection.get`, deck/note-type caches.
- [ ] Implement create/update/move/delete wrappers.
- [ ] Implement bounded concurrency and operation polling.
- [ ] Add client tests with the injected transport fake.
- [ ] Settings: connection test.

### M3 — Identity, index, and resolution

- [ ] Implement persisted state schema and load/save.
- [ ] Persist note-type/deck metadata and add offline `unvalidated` handling.
- [ ] Implement per-file matching (exact, LCS, gap pairing, cross-file moves, missing-file pre-pass).
- [ ] Implement source provider (active editor buffer vs `cachedRead`).
- [ ] Implement `CardResolutionService` and widget status lookup.
- [ ] Implement mtime/size skip, error-file retry, and config-revision invalidation.
- [ ] Implement orphan detection safety for partial/validation-error files.
- [ ] Add matcher tests for all scenarios in 8.5 and 8.5.1.

### M4 — Sync engine

- [ ] Implement sync lock and scan/plan/execute pipeline.
- [ ] Implement grouped `notes.createMany` creates.
- [ ] Implement parallel updates, field/tag diffs, deck moves.
- [ ] Handle notFound/recreate, editorConflict, busy/staleSession.
- [ ] Implement error lifecycle (`error`, `needsReview`, retry, explicit unknown-outcome retry).
- [ ] Persist state after batches; surface unknown outcomes.
- [ ] Implement sync report and per-card status updates.

### M5 — Orphans, commands, polish

- [ ] Implement orphan detection and cleanup command, including partial-file suppression.
- [ ] Implement commands, ribbon, settings tab, and retry-failed command.
- [ ] Implement "Open in Anki".
- [ ] Handle parse/validation errors without orphan deletion.
- [ ] README: syntax reference, setup, AnkiConnect v1 requirement, limitations.

### M6 — Verification

- [ ] `bun run lint`, `bun run build`, `bun test`, `svelte-check`, `check:read-only`.
- [ ] Joint real-server smoke test with the user in a scratch vault (final gate; the agent cannot reach the installed v1 server).
- [ ] Update `versions.json`/manifest and release artifacts.
- [ ] Review for forbidden vault writes.

---

## 17. Risks and mitigations

| Risk | Impact | Mitigation |
| --- | --- | --- |
| AnkiConnect v1 unavailable or changed | Plugin cannot connect | Runtime `api.describe` gate (`apiMajor === 1`), clear connection test, final joint smoke test |
| Real v1 server untestable during implementation | Integration bugs reach the end | Pure logic/client transport covered by tests; final smoke test is an explicit milestone gate |
| Identity ambiguity after complex edits/reorders | Wrong note update or duplicate | Conservative matching; never silently retarget; ambiguity report; ID-free limitation documented |
| State loss | Duplicates on next sync | Versioned state, backup/export later; document limitation |
| Svelte mount lifecycle in code-block widgets | Leaks or blank cards | Use `MarkdownRenderChild` and `unmount`; test in both views |
| Markdown rendering differences between Obsidian and Anki | Formatting drift | MVP text/basic Markdown; define conversion; defer media |
| Anki editor open during write | Sync errors | Surface `editorConflict`; tell the user to close the editor |
| Unsaved editor buffer is synced | Pushes content not yet written to disk | Explicit sync only; report notes buffer use; no vault writes; next sync reconciles to saved content |
| Ambiguous write outcome | Duplicate note or lost update | `needsReview` status; no automatic retry; explicit guarded retry |
| Large vault/state | Slow startup/save | mtime skip; hashes/metadata only; split state later if needed |
| Plugin ID collision in the community catalog | Release blocked | Confirm the final ID before first release; manifest ID is stable after release |
| Duplicate policy choices | Unexpected duplicates or blocked sync | MVP allows duplicates; expose setting; document |

---

## 18. Decisions left to the builder

- The exact similarity scoring used for gap pairing (token Dice, trigram Jaccard, etc.), as long as it is deterministic and testable.
- The Markdown→HTML conversion path for Anki fields, as long as basic Markdown is supported and unsupported media is reported.
- Whether the index lives in `data.json` or a sidecar file; start with `data.json`, split if measurements justify it.
- The visual styling of the card widget and report.
- Test fixture layout and the injected transport fake.

---

## 19. Approval checklist

- [ ] One-way sync only; Obsidian source of truth; no vault writes.
- [ ] No user-authored IDs; plugin-owned identity with conservative matching.
- [ ] One `anki` block per card, one Svelte element.
- [ ] Explicit sync only; no debounced save sync.
- [ ] Text/basic Markdown MVP; media/audio deferred.
- [ ] Orphan cleanup explicit; no automatic Anki deletions.
- [ ] AnkiConnect API v1 only.
- [ ] Desktop only.
