# Card Editor Modal Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use subagent-driven-development (recommended) or executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add a modal card editor with live Obsidian preview and safe block-body writes.

**Architecture:** Parser keeps raw source fields/body. Pure helpers update YAML fields and replace a validated block body. A writer uses the open editor or `vault.process`. A Svelte card button opens an Obsidian modal that previews the focused field.

**Tech Stack:** TypeScript, Bun, Svelte 5, Obsidian, `yaml`.

**Spec:** `docs/superpowers/specs/2026-11-28-card-editor-design.md`

## Global Constraints

- Only the block body is written; the UUID comment and metadata are untouched.
- Sync remains explicit; saving does not contact Anki.
- `bun run check:read-only` allows only UUID and block-body writers.
- Coverage stays at 99%.

## Review Focus

1. Save preserves metadata and multiline fields.
2. Cloze editor shows raw shorthand.
3. Stale or non-`anki` ranges are rejected.
4. Active editor content is not clobbered.
5. Preview renders MathJax through Obsidian.

---

### Task 1: Raw card fields and pure block editing

**Files:** `src/types.ts`, `src/parser/parse-note.ts`, `src/parser/block-edit.ts`, tests.

- [ ] Test raw cloze fields remain `{x}` while compiled fields use `{{c1::x}}`.
- [ ] Test `updateBlockFields` preserves `model/deck/tags` and updates multiline fields.
- [ ] Implement `sourceFields`/`sourceBody` on `CardDraft`/`ParsedCard`; helper `updateBlockFields`.
- [ ] Run tests/coverage; commit.

### Task 2: Block writer and read-only allowlist

**Files:** `src/obsidian/block-writer.ts`, `scripts/check-read-only.ts`, tests.

- [ ] Test pure `replaceBlockBody` checks fences and replaces only the body.
- [ ] Implement writer using open editor or `vault.process`; allowlist it.
- [ ] Run tests/read-only check; commit.

### Task 3: Editor modal and card button

**Files:** `src/obsidian/card-editor-modal.ts`, `src/obsidian/sync-service.ts`, `src/ui/CardWidget.svelte`, `CardWidgetChild.ts`, `register-card-processor.ts`, `main.ts`.

- [ ] Implement modal with field textareas, focused-field preview, Save/Cancel.
- [ ] Add `onEdit` through the widget chain and `SyncService.openCardEditor`.
- [ ] Save updates block body, emits status, and notices.
- [ ] Run check/build/lint; commit.

### Task 4: Docs and final verification

- [ ] Update README, syntax, architecture, AGENTS.
- [ ] Run tests, coverage, check, build, lint, read-only.
- [ ] Commit.
