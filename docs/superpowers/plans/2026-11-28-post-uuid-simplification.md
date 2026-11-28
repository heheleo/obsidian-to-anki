# Post-UUID Simplification Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use subagent-driven-development (recommended) or executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Remove the legacy identity path, shrink state, and add a reset-card-index control now that every block is expected to carry a UUID.

**Architecture:** The matcher becomes an explicit-ID lookup plus duplicate/move/orphan checks. Missing UUIDs are always assigned fresh; no old state entry is reused. `FileEntry` loses `order/hashes`. A settings button clears cards/files with confirmation.

**Tech Stack:** TypeScript, Bun, esbuild, Svelte 5, Obsidian API, AnkiConnect v1.

**Spec:** `docs/superpowers/specs/2026-11-28-post-uuid-simplification-design.md`

**Status:** Implemented on `simplify-post-uuid`. Task 2's planner was folded into `planMissingCardIds(cards, generateId)`; the remaining checkboxes describe the completed work.

## Global Constraints

- UUID comments remain the only vault writes.
- Settings and cached note types/decks survive **Reset card index**.
- The plugin never deletes Anki notes automatically.
- `bun run check:read-only` remains clean.
- Coverage gate stays at 99% lines/functions for measured source.

## Review Focus

1. Reset clears cards/files but not settings.
2. A block without a UUID gets a fresh ID and never reuses an old note.
3. Duplicate UUIDs across live files are rejected.
4. Moves keep the same note; deleted files orphan without deleting Anki notes.
5. Removing `order/hashes` does not break incremental skip or orphan detection.

---

### Task 1: Shrink state and make the matcher explicit-only

**Files:** `src/types.ts`, `src/sync/state.ts`, `src/sync/matcher.ts`, `src/sync/resolution.ts`, `src/obsidian/sync-service.ts`, tests.

**Interfaces:**
- `FileEntry { path: string; mtime: number; size: number }`
- `MatchFileInput { file, cards, previous?, cardsById }`; no `generateId`; every card must have `sourceId`.
- `MatchVaultInput { files, state, currentPaths? }`; no `generateId`.
- `MatchVaultResult { files, orphanedIds, ambiguous }`; no `transfers`.
- `resolveCard` returns by `sourceId`/line without `matchFile`.

- [ ] Write failing tests for: explicit assignment, missing `sourceId` rejected, duplicate in file, duplicate across parsed/unparsed live files, move retains note, deleted file orphan, removed block orphan, nextFile shape.
- [ ] Run tests, confirm failures.
- [ ] Implement state shrink, matcher, resolution; remove legacy parse/match/transfer code.
- [ ] Update `sync-service` calls (remove `generateId`, `matchFile` import, transfers).
- [ ] Run `bun test`, `bun run check`, `bun run test:coverage`.
- [ ] Commit.

### Task 2: Assign fresh IDs only, remove migration helpers

**Files:** `src/sync/uuid-insert.ts`, `src/obsidian/sync-service.ts`, tests.

**Interfaces:**
- `planMissingCardIds(cards: ParsedCard[], generateId: () => string): CardIdInsertion[]` (or inline).
- Remove `findMovedCardId`, overrides, legacy `matchFile` migration.

- [ ] Write failing test: two ID-less cards get distinct fresh IDs; no state lookup; ID validation still applies.
- [ ] Implement fresh-ID insertion in `migrateMissingIds`/rename `ensureMissingIds`; no legacy match.
- [ ] Remove `findMovedCardId` and old migration tests.
- [ ] Run tests/coverage.
- [ ] Commit.

### Task 3: Add Reset card index control

**Files:** `src/obsidian/sync-service.ts`, `src/obsidian/settings-tab.ts`, `src/obsidian/report-modal.ts` (or new modal), tests if pure helper.

**Interfaces:**
- `SyncService.resetCardIndex(): Promise<void>` clears `state.cards/files`, saves, emits.
- Settings render button opens a confirmation modal; confirm calls reset and shows a Notice.

- [ ] Write failing test for a pure `clearIndex(state)` helper returning empty cards/files while preserving settings/metadata? (Settings live outside state.)
- [ ] Implement reset + modal + settings control.
- [ ] Run check/build/lint.
- [ ] Commit.

### Task 4: Docs and final verification

**Files:** `README.md`, `AGENTS.md`, `docs/how-sync-works.md`, `docs/syntax.md`.

- [ ] Document reset, no-migration behavior, removed state fields.
- [ ] Run `bun test`, `bun run test:coverage`, `bun run check`, `bun run build`, `bun run lint`, `bun run check:read-only`.
- [ ] Commit.

## Self-Review

- Reset must not clear `settings`, `noteTypes`, or `decks`.
- All UUID writes still go through `uuid-writer.ts`.
- Coverage tests for removed code must be removed with it.
- The coverage gate must remain 99%.
