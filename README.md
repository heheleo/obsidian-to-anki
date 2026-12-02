# Obsidian to Anki

Flashcards in your Obsidian notes, synced to Anki.

Write a fenced `anki` block and it renders as a card in Live Preview and Reading view. Run a sync and the plugin creates or updates the matching note in Anki. Your obsidian notes are never changed and the plugin only pushes changes to Anki.

![Screenshot of inline cards](assets/ss-2.png)
![Screenshot of card editor](assets/ss-1.png)

## Features

- **Inline cards** that show the note type, deck, tags, status, and front.
- **Basic and cloze notes**, with note defaults in frontmatter.
- **Card editor** with live Markdown and LaTeX preview.
- **Explicit sync** for the current note or the whole vault.

## Requirements

- Obsidian desktop 1.13.0 or newer.
- Anki desktop with AnkiConnect extension.

## Getting started

1. Start Anki with AnkiConnect enabled.
2. Open **Settings → Obsidian to Anki**, confirm the endpoint (default `http://127.0.0.1:8765/api/v1`), and select **Test connection**.
3. Add an `anki` block to a note. See [Card syntax](#card-syntax) below.
4. Run **Sync current note** from the command palette, or select **Sync** on the card. The first sync adds the hidden card-ID comment and creates the Anki note.

## Card syntax

Set defaults once per note:

```yaml
---
anki:
    deck: Languages::Japanese
    model: Basic
    tags: [jp, chapter-1]
---
```

Then write one block per card:

````markdown
```anki
Front: 猫
Back: cat
```
````

Override defaults in the block:

````markdown
```anki
deck: Languages::Japanese::Verbs
tags: [verbs, n5]
Front: 食べる
Back: to eat
```
````

For cloze notes, use single-brace shorthand and the plugin compiles it to Anki's `{{c1::...}}` syntax:

````markdown
```anki
model: Cloze
Text: The capital of Australia is {Canberra}.
```
````

Do not copy a block together with its `<!-- anki-card: ... -->` comment. The comment is the card's identity, and duplicate IDs are rejected.

## Developing

Requires [Bun](https://bun.sh).

```bash
bun install
bun run dev      # watch and rebuild main.js
bun run build    # production build
```

Load the plugin by copying `main.js`, `manifest.json`, and `styles.css` into `<Vault>/.obsidian/plugins/obsidian-to-anki/`, then reload Obsidian and enable it in **Settings → Community plugins**.

Checks:

```bash
bun test
bun run check
bun run lint
bun run check:read-only
```

## License

0-BSD
