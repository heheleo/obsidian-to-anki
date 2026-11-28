# Obsidian to Anki

Inline flashcards in Obsidian notes, synced one-way to Anki through AnkiConnect API v1.

Each fenced `anki` block renders as a card in Live Preview and Reading view. Obsidian remains the source of truth: the plugin reads notes and writes to Anki, plus one hidden card-ID comment per block.

## Requirements

- Obsidian desktop 1.13.0 or newer (declarative settings API).
- Anki desktop with an AnkiConnect build that exposes the **API v1** endpoint (`POST /api/v1`, JSON-RPC 2.0).
- [Bun](https://bun.sh) for development.

The plugin is desktop-only because AnkiConnect runs on the same machine as Anki.

## Install for development

```bash
bun install
bun run dev
```

`bun run dev` watches `src/` and rebuilds `main.js`. To load the plugin, copy `main.js`, `manifest.json`, and `styles.css` into:

```text
<Vault>/.obsidian/plugins/obsidian-to-anki/
```

Then reload Obsidian and enable **Obsidian to Anki** in **Settings → Community plugins**.

For a production build:

```bash
bun run build
```

## Card syntax

Note-level defaults are optional:

```yaml
---
anki:
    deck: Languages::Japanese
    model: Basic
    tags: [jp, chapter-1]
---
```

One block is one card:

````markdown
```anki
Front: 猫
Back: cat
```
````

Override the defaults per block:

````markdown
```anki
deck: Languages::Japanese::Verbs
tags: [verbs, n5]
Front: 食べる
Back: to eat
```
````

Multiline fields use YAML block scalars:

````markdown
```anki
Front: |
    What is the capital of Australia?
Back: |
    **Canberra**

    It became the capital in 1913.
```
````

### Cloze cards

Use single-brace shorthand. The plugin compiles it to Anki's `{{c1::...}}` syntax.

````markdown
```anki
model: Cloze
Text: The capital of Australia is {Canberra}.
```
````

- `{Canberra}` becomes `{{c1::Canberra}}`.
- `{Canberra|city}` adds a hint.
- `{2:Paris}` sets an explicit group.
- Repeated `{1:...}` markers put several deletions on the same card.
- Auto-numbered markers take the lowest unused group, left to right.
- `\{`, `\}`, and `\|` escape literals.
- Shorthand is ignored inside math (`$...$`, `$$...$$`, `\(...\)`, `\[...\]`), inline code, and fenced code.
- Anki receives inline `$x$` as `\(x\)` and display `$$x$$` as `\[x\]`; existing Anki delimiters pass through.
- Native `{{c1::...}}` syntax passes through unchanged.

Full examples are in [docs/syntax.md](docs/syntax.md).

## Commands

- **Sync current note** — sync cards in the active note.
- **Sync vault** — incremental sync of changed notes.
- **Retry failed cards** — retry non-review errors.
- **Test Anki connection** — verify the endpoint and API version.
- **Embed card identifiers** — add missing UUID comments without syncing (connect once first so note types are cached).
- **Clean up orphaned Anki notes** — explicitly delete notes whose blocks are gone.
- **Show last sync report** — reopen the last result.

Each card also has an **Edit** button. It opens a field editor with a live Obsidian Markdown/LaTeX preview; saving rewrites that block only, and you still sync explicitly.

The ribbon icon also runs **Sync vault**.

## Sync behaviour

- Sync is always explicit. There is no auto-sync or debounced save sync.
- The plugin writes only the hidden UUID comment and, when you use **Edit**, the edited card block body. It never touches decks, models, frontmatter, or other note content.
- It reads the active editor buffer (including unsaved changes) or the file on disk.
- Anki-side edits are ignored. Changing a card in Obsidian updates the same Anki note.
- Removing a block marks its card orphaned. It never deletes the Anki note until you run **Clean up orphaned Anki notes**.
- Card identity is the UUID embedded after the block. A block without a UUID gets a fresh one; the plugin does not reuse an old hash-based mapping.
- Duplicate UUIDs are rejected as conflicts; never copy a whole block including its ID comment.
- **Reset card index** in settings forgets the UUID-to-note mapping while keeping settings and cached metadata. The next sync creates new notes for existing Anki cards; it does not delete them.
- New cards are created with Anki's duplicate check disabled by default; change **Allow duplicate notes** in settings if you want Anki to reject duplicates.
- Images, audio, PDFs, and other media are not uploaded in this MVP. Embedded media may appear as broken links in Anki; media support is a later slice.

## Settings

- AnkiConnect endpoint (default `http://127.0.0.1:8765/api/v1`) and optional API key.
- Default note type, deck, and tags.
- Create missing decks.
- Allow duplicate notes.
- Concurrency (1–8).
- Recreate notes deleted in Anki.
- Debug logging.
- Reset card index (destructive; keeps settings).

## API v1

This plugin targets the API documented in [docs/ANKICONNECT_API_V1.md](docs/ANKICONNECT_API_V1.md). On connect it calls `api.describe` and refuses to run against a server that does not report `apiMajor: 1`.

Because the real v1 server is installed on the user's machine, the implementation is verified with unit tests, `svelte-check`, a production build, and a final joint smoke test in a scratch vault.

## Development checks

```bash
bun test
bun run test:coverage
bun run check
bun run build
bun run lint
bun run check:read-only
```

`test:coverage` enforces the thresholds in `bunfig.toml` (99% lines and functions) and also fails when an in-scope `src/` module never appears in the report, so a new file cannot escape the gate by not being imported by a test. Modules that need a live Obsidian app or the Svelte compiler (`src/main.ts`, `src/obsidian/**`, and the widget bindings) are excluded from the coverage denominator; `svelte-check`, the production build, and the scratch-vault smoke test cover them.

`check:read-only` fails if source code calls a vault-mutating Obsidian API outside the two allowlisted writers (`uuid-writer.ts` and `block-writer.ts`).

## How sync works

For a guided tour of parsing, identity matching, hashing, planning, Anki execution, and every source file, see [docs/how-sync-works.md](docs/how-sync-works.md).

## Limitations

- Desktop only.
- One-way push only.
- No media upload yet.
- No scheduling or review UI.
- State loss can cause duplicate notes because Anki notes do not carry an ID authored by this plugin.
- Markdown is rendered to HTML for normal note fields; media URLs pointing at the vault are not valid inside Anki.

## License

0-BSD
