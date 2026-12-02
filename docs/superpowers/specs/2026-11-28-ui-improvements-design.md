# Card UI/UX implementation design

**Status:** implementation design — direction approved from the mockup review
**Date:** 2026-11-28
**Mockups:** `mockups/ui-explorations.html`
**Scope:** inline card previews, card editor, sync progress and result dialogs

---

## 1. Intent

Replace the current minimum-viable card UI with the approved mockup directions: a card that reads like note content, an editor that shows the whole card and protects unsaved work, and a sync report that makes the outcome and the next action obvious.

Two constraints stay non-negotiable: Obsidian is the source of truth, and syncing remains explicit. Nothing in this work adds an automatic sync, a vault write outside the existing block-body writer, or a network call outside AnkiConnect.

## 2. Decisions from the review

| Question | Decision |
| --- | --- |
| Three preview layouts | **Hybrid + compact setting.** Basic cards use the status-first shell (A). Cloze cards use the answer-first treatment (B). A global **Compact card previews** setting switches every card to the compact row (C), off by default. |
| Two editor layouts | **Split pane by default, focus mode when the desktop window is narrow** (below 760px of content width). No mobile layout, no mobile testing. |
| Running sync state | **Live progress, no cancel.** Counts and the current card stream from the engine; there is no cancel button. |
| Save behavior | **Save only.** Saving writes the block body; syncing stays explicit. |
| Metadata editing | Out of scope; the editor remains field-only. |
| Clean sync report | Keep today's behavior: the result dialog opens after a command sync. |

No mobile work: the plugin stays `isDesktopOnly`, and no touch, safe-area, or phone breakpoints are added.

## 3. Goals

- Status, tags, deck/model, answer state, and actions are legible without opening Anki.
- A failed card says what happened and offers the relevant next step inline.
- Cloze cards hide answers until reveal, and reveal fills the blanks in place.
- The editor previews the whole card, marks unsaved changes, validates cloze input before save, and supports `Mod+Enter`.
- The sync dialog shows running progress, a clean summary, a grouped attention list, or an Anki-offline recovery state.
- The compact setting applies immediately without reloading the vault.

## 4. Non-goals

- Two-way sync, reviewing, scheduling, or Anki-side editing.
- Editing deck, model, tags, or frontmatter in the editor.
- WYSIWYG editing, rich-text toolbars, or media.
- Persisting the last report across a plugin reload.
- Per-file grouping in the report.
- Auto-sync after save, or canceling a running sync.

## 5. UX specification

### 5.1 Card preview

One Svelte component renders all three treatments. Shared structure:

- **Shell:** status rail on the left, one-line metadata (`model / deck`), status pill, tag row, content, footer.
- **Status:** `new` blue, `modified` amber, `synced` green, `error` red with label **Sync failed**, `needsReview` amber with a clock, `orphaned` red, `unvalidated` muted with label **Connect to Anki**.
- **Footer:** relative last-synced text, then **Edit**, **Anki**, **Sync**. **Anki** is disabled when the card has no note ID. Controls are keyboard reachable; hover only changes emphasis.
- **Error:** an inline block replaces the plain message: icon, message, **Retry** and **Edit**. Retry re-runs the file sync.
- **Basic:** front field; **Show answer** reveals the remaining fields with their labels.
- **Cloze:** compile the cloze field for display, hide each deletion behind a blank (hint text when present), show the deletion count, and reveal answers inline in place. Back fields (for example **Extra**) appear after reveal.
- **Compact:** a one-line header (chevron, status, preview text, model, hover actions) and an expandable body. Cards in `error` or `needsReview` start expanded. Errors remain inside the expanded body.
- **Relative time:** `just now`, `N min ago`, `N h ago`, `yesterday`, then a short date. Unsynced cards say **Not synced yet**.

Cloze rendering must preserve Markdown formatting across a deletion (`**{{c1::x}}**`). Build the display string with a private-use placeholder per deletion, render it once through Obsidian's `MarkdownRenderer`, then replace placeholder characters in text nodes with either a blank span (with hint) or an answer span. This is a pure helper plus a small DOM pass, and it replaces the current `[hint]` string approach.

### 5.2 Card editor

A single editor component with two layouts, chosen by the modal's measured content width (no media queries, no mobile code).

- **Split (default):** fields on the left, whole-card preview on the right. A Front/Back segmented control switches the preview; for cloze cards the preview also has a **Show answers** toggle. Fields show a character count. The preview is debounced and rendered through `MarkdownRenderer`.
- **Focus (narrow):** field tabs, one large textarea, a pinned card preview strip, and the same reveal control. Dirty fields get a dot; an invalid field gets a red dot.
- **Dirty state:** an **Unsaved** pill appears as soon as any field differs from the opened values. **Save** is disabled until there is a change and the values validate.
- **Save:** writes the block body through the existing `updateBlockFields` + `writeBlockBody` path, emits the card refresh, shows **Saved to note — sync when ready**, and closes. No Anki call.
- **Cancel / Esc / X:** if dirty, the footer switches to **Discard changes?** with **Keep editing** and **Discard**. If clean, it closes immediately.
- **Keyboard:** `Mod+Enter` saves when valid.
- **Validation:** cloze cards use `compileCloze` on the cloze field. Any issue blocks Save and shows the first message inline under the field; empty cloze fields and tables with no markers are invalid. Non-cloze cards have no extra validation.
- **Metadata:** deck, model, tags, and UUIDs remain read-only and are not shown as editable fields.

### 5.3 Sync progress

- Every command-driven sync (vault, current note, retry failed, ribbon) opens a progress dialog before the work starts.
- Phases: **Preparing** (metadata/parse, indeterminate), then **Writing card N of M** with a bar and the current card's deck + preview.
- Progress is pushed by the engine, not polled. No cancel action; the footer shows elapsed seconds and a plain note that cards already written stay in Anki.
- When the run ends the progress dialog closes and the result dialog opens. If the run throws before producing a result, an error dialog opens instead.
- Syncing a single card from the inline widget keeps the current lightweight behavior: a `Notice` with a one-line summary, no modal.

### 5.4 Sync result

One dialog with three data states plus an error state.

- **Clean:** hero check, **Everything is in sync** when nothing changed (or **N cards synced**), subtitle, stat row (Created / Updated / Unchanged / Failed), reassurance line, footer **Done** and **Show details**. Details expand into the per-card list.
- **Needs attention:** amber hero, headline `X synced · N need attention`, subtitle. Stat row with Failed in red. Tabs **Needs attention (N)** and **Details (M)**.
- **Attention list:** grouped by cause, not card. Groups: connection, validation, conflict, note-type change, unsupported capability, unknown outcome, parse/ambiguous. Each row shows the affected count, a one-line explanation, the first affected card (preview + `file:line` when known), and actions:
  - Connection: **Retry**, **Open Anki**.
  - Validation / model change: **Edit card** (opens the editor at that card), **Open note** for parse-level issues.
  - Conflict: **Open in Anki**.
  - Unknown outcome: **Check in Anki** (opens the note when available), **Retry anyway** with duplicate warning.
  - Ambiguous: **Open note**.
- **Failure:** a distinct error dialog. When the thrown error is a connection failure it uses the mockup's three recovery steps, endpoint, collapsible request detail, **Copy error**, and **Test connection**. Other thrown errors use a generic **Sync failed** title with the message and no Anki steps.
- **Details:** per-card outcomes from the run: check icon, preview, action (Created / Updated / Unchanged / Failed), file. First 50, then "and N more".
- **Footer actions:** **Copy summary** (clipboard with a Notice fallback), **Retry N failed** (runs the retry command with progress), **Done**.
- The existing **Show last sync report** command opens the same dialog.

## 6. Data and interfaces

### 6.1 Result detail

Extend the in-memory sync result; nothing here is persisted.

```ts
export interface SyncOutcome {
  cardId: string;
  action: 'created' | 'updated' | 'skipped' | 'failed' | 'needsReview';
  kind: ErrorKind | null;
}

export interface SyncError {
  cardId: string | null;
  message: string;
  kind: ErrorKind; // new
  file?: string;   // new, for parse/global errors
  line?: number;   // new
}

export interface SyncResult {
  // existing counts ...
  entries: SyncOutcome[]; // new
}
```

`recordFailure`, create/update success, skip, and needs-review planning all append an entry. Parse issues append errors with `kind: 'validation'` and no card. Unknown-outcome cards remain in `needsReviewIds` for compatibility.

### 6.2 Progress

```ts
export type SyncPhase = 'preparing' | 'writing' | 'saving';

export interface SyncProgress {
  phase: SyncPhase;
  done: number;
  total: number | null;
  current: { preview: string; deck: string } | null;
}
```

`executePlan` receives an optional `onProgress` in `SyncRuntime`, computes `total = creates + updates`, and reports after each create chunk and each update settles. Concurrency uses one shared counter (single-threaded event loop; no locking needed). `SyncService` owns the current progress and a `subscribeProgress` listener; it clears progress in `finally`.

### 6.3 Report view model

Add `src/sync/report-view.ts`: a pure function that takes `SyncResult`, a card lookup (`id → CardEntry | undefined`), and a duration, and returns:

- `state: 'clean' | 'attention'`
- headline, subtitle, stat tiles
- `retryCount` and `retryIds` (= failed cards whose kind is not `modelChange` or `validation`), and `detailTotal`
- attention groups with kind, title, detail, affected cards, optional file, actions
- detail rows

The Svelte report consumes only this model, so grouping and copy get unit tests without an Obsidian app.

### 6.4 Widget props

`CardWidget` gains `lastSyncedAt`, `compact`, `hasNoteId`, `error`/`errorKind`, and an `onRetry` (or reuses `onSync`). `CardWidgetChild` keeps the status store and adds a compact store fed by a `getCompact()` dependency; the settings tab emits through `SyncService` so the layout updates without a reopen. `cardStateAt` returns `lastSyncedAt`, `error`, and `errorKind` alongside the resolved card.

### 6.5 Settings

Add `compactCards: boolean` (default `false`) to `PluginSettings`, normalization, and a new **Appearance** group with **Compact card previews**. Saving emits the service change so mounted widgets re-render. No schema migration is needed.

### 6.6 Resolutions from the builder check

These are binding for implementation.

1. **Status precedence.** `error`, `needsReview`, and `orphaned` win over `modified`. `statusOf` only reports `modified` for a healthy entry whose hash differs from the synced hash. `snapshotAt` also returns the stored `error` and `errorKind`; the widget shows `entry.error ?? parseMessage` in its inline error block. A card edited after a failure keeps showing **Sync failed** until a successful retry.
2. **What needs attention.** A run needs attention when `failed > 0`, `needsReview > 0`, `ambiguous.length > 0`, or there is at least one `SyncError` with `cardId: null` (parse/global errors). `attentionCount` is the sum of those four sources; failed card errors are not double-counted. Details include failed and needs-review rows with their own labels.
3. **No-op runs.** Do not print a card total on a run with no changes. Clean copy is **Everything is in sync** plus **Nothing changed since the last sync** when `created + updated === 0`, and **N cards synced** plus **Your notes and Anki match** otherwise. The stat tiles carry the counts.
4. **Retry is run-scoped.** Add `SyncService.retryCards(cardIds: string[]): Promise<SyncResult>`, which syncs only the files containing those cards and throws when none are retryable. The report's **Retry N failed** and each connection group's **Retry** call this with that group's failed IDs. The existing vault-wide `retryFailed()` stays for the command **Retry failed cards**. Needs-review cards keep the separate **Retry anyway** action.
5. **The cloze field is data, not a convention.** Add `clozeField: string | null` to `CardDraft`/`ParsedCard`; `parseNoteFile` sets it from `resolveClozeField(values.model)` for cloze cards and `null` otherwise. The widget, editor, and validation use `card.clozeField`; the first-field fallback remains only for legacy cards constructed without it.

## 7. Architecture and file ownership

- **Core (`src/sync`, `src/settings.ts`, `src/obsidian/sync-service.ts`)**: result entries, error kinds, progress, report view model, settings, service actions (`retryAll`, `openCardById`, `testConnection`), card state additions. Unit tests for every new pure helper.
- **Widget (`src/ui/CardWidget.svelte`, `CardWidgetChild.ts`, `register-card-processor.ts`, `src/ui/cloze-render.ts`)**: shell, basic/cloze/compact treatments, placeholder cloze rendering, relative time.
- **Editor (`src/ui/editor/CardEditor.svelte`, `src/ui/editor/editor-model.ts`, `src/obsidian/card-editor-modal.ts`)**: Svelte component mounted in the Obsidian `Modal`, split/focus, dirty/validation, save/cancel.
- **Report and progress (`src/ui/report/*`, `src/ui/progress/*`, `src/obsidian/report-modal.ts`, `src/obsidian/sync-progress-modal.ts`, `src/obsidian/commands.ts`)**: dialogs, issue grouping, actions, command orchestration, offline state.
- **Shared UI (`src/ui/common/Icon.svelte`)**: inline SVG icons; no new runtime dependency.
- Svelte components are mounted with `mount`/`unmount`; `styles.css` only holds global entry styles and modal sizing. Component styles stay scoped.

## 8. Constraints and invariants

- Only `src/obsidian/block-writer.ts` may write vault content; `bun run check:read-only` must stay green.
- Saving never calls Anki; sync never writes note content except the existing card-ID insertion path.
- No new network endpoints or telemetry; the only requests remain to the configured AnkiConnect endpoint.
- Desktop only; no mobile layout, no mobile testing.
- `SyncResult` and progress are in-memory only.
- Report actions are explicit; no destructive action without a label that says so.

## 9. Testing and verification

- Unit tests: settings normalization, relative time, cloze placeholder builder, report view model (clean/attention/offline-adjacent), progress reducer, engine entries and error kinds, existing report formatting.
- 99% coverage on core stays enforced; add new Svelte/UI paths to `bunfig.toml` coverage ignore patterns (the same rationale as the current widget).
- `bun run check`, `bun test`, `bun run test:coverage`, `bun run lint`, `bun run build`, `bun run check:read-only`.
- Manual matrix: all statuses, basic + cloze + compact, reveal, error retry, editor split/focus, dirty/discard/validation/save, running → success, partial failure, offline, light/dark theme.

## 10. Risks

- **Markdown placeholders:** Obsidian's renderer may alter private-use characters or text splitting. Verify with a manual card containing bold, links, math, and multiple clozes; fall back to per-segment rendering if needed.
- **Svelte-in-Modal lifecycle:** mount on `onOpen`, unmount on `onClose`; ensure ResizeObserver and subscriptions are disconnected.
- **Progress with concurrency:** updates settle out of order; only counts and the latest current card are shown, so ordering does not matter.
- **Report actions:** opening the editor from a failure needs the card's current line. Resolve by parsing the file and matching `sourceId`; if it moved or vanished, fall back to opening the note.
- **Dialog fatigue:** keeping the result dialog on every command sync matches current behavior and the approved mockup; revisit only if it proves noisy.

## 11. Deliberately left to the builder

- Exact icon paths, spacing values, and transition timings not visible in the mockup.
- Whether the report details list is a tab or an expandable section on clean runs.
- Whether the progress dialog shows elapsed time or an indeterminate footer.
- The precise copy for error-kind group titles beyond the mockup examples.
