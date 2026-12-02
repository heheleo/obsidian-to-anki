# Card syntax reference

One fenced `anki` block is one card. Blocks are rendered in Live Preview and Reading view; click into a block to edit its source.

## Note-level defaults

```yaml
---
anki:
    deck: Languages::Japanese
    model: Basic
    tags: [jp, chapter-1]
---
```

Every block in the note inherits these values. Block tags merge with note tags.

## Basic cards

````markdown
```anki
Front: 猫
Back: cat
```
````

The first field is shown as the question; remaining fields are shown after **Show answer**.

All fields of the note type are addressable. Fields you omit become empty strings.

## Cloze cards

````markdown
```anki
model: Cloze
Text: The capital of Australia is {Canberra}.
```
````

The plugin compiles single-brace shorthand to Anki's native cloze syntax before syncing.

### Shorthand rules

- `{Canberra}` → `{{c1::Canberra}}`
- `{Canberra|city}` → `{{c1::Canberra::city}}`
- `{2:Paris}` → `{{c2::Paris}}`
- `{2:Paris|city}` → `{{c2::Paris::city}}`
- Repeated `{1:...}` markers put multiple deletions on the same card.
- Auto-numbered markers receive the lowest positive group not reserved or already used, in left-to-right order.
- `{{c1::Canberra}}` pasted from Anki passes through unchanged.

### Escaping and protected text

- `\{` and `\}` produce literal braces.
- `\|` produces a literal pipe.
- Shorthand is ignored inside math (`$...$`, `$$...$$`, `\(...\)`, `\[...\]`), inline code, and fenced code. `$\frac{1}{2}$` is left alone.
- For Anki, inline `$...$` is converted to `\(...\)` and display `$$...$$` to `\[...\]`. Existing Anki delimiters pass through. Obsidian keeps the dollar syntax in the source.
- Nested shorthand is not supported in this MVP; the block reports a validation error instead.
- Braces inside math delimiters are ignored while scanning a deletion, so `{$\frac{1}{2}$}` is one cloze, not a nested one. The same applies to `\(\frac{1}{2}\)`, `$$\frac{a}{b}$$`, and to `|` characters inside math. Hints still work after the math: `{$\frac{1}{2}$|fraction}`.

The compiled cloze text is what is validated, hashed, and sent to Anki. The source keeps the shorthand.

## Card IDs

Every synced block gets a plugin-generated UUID in a hidden HTML comment immediately after the closing fence:

````markdown
```anki
Front: 猫
Back: cat
```
<!-- anki-card: 550e8400-e29b-41d4-a716-446655440000 -->
````

- You do not author this value. The plugin inserts it on the first sync, or when you run **Embed card identifiers**.
- The UUID is the card's stable identity and the key used in plugin state.
- The comment is hidden in Reading view; it is visible in source mode.
- Do not copy the comment with the block. Two blocks with the same UUID are rejected as a conflict.
- If you delete the comment, the block is treated as new: the next sync writes a fresh UUID and creates a new Anki note. The old note is left behind.
- Existing notes are not migrated. A block without a comment gets a fresh UUID and a new Anki note. **Reset card index** clears the local mapping deliberately.
- **Embed card identifiers** requires the note-type cache from one prior Anki connection.

## Metadata keys

The reserved keys are:

- `deck` — target Anki deck name.
- `model` — Anki note type name.
- `tags` — list or comma-separated string.

Every other top-level key is a field name and is case-sensitive. A field name must exist on the chosen note type.

## Validation

A block renders an error instead of syncing when:

- the YAML cannot be parsed;
- `model` is unknown;
- a field name is not on the note type;
- a field value is not a scalar;
- a tag contains whitespace;
- a cloze card has no cloze markers.

A validation error in any block suppresses orphan detection for that file, so a typo cannot make an Anki note appear deleted.

## Sync identity

You do not need to create IDs. The plugin stores a UUID in the hidden comment and keeps the UUID-to-Anki-note mapping in `data.json`.

Use **Edit** on a card to change its fields in a modal with a live Markdown/LaTeX preview. The editor shows source values, so cloze content uses `{...}` shorthand. Saving rewrites only that block body; sync separately. There is no hash or sequence matching: a block with a UUID updates the same note; a block without one gets a fresh UUID and a new note.

If the comment is removed, the block is treated as new and its old note is left behind. Use **Reset card index** in settings to forget every mapping deliberately; this keeps settings and cached metadata but makes the next sync create new notes.
