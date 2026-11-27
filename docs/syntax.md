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
- Nested shorthand is not supported in this MVP; the block reports a validation error instead.

The compiled cloze text is what is validated, hashed, and sent to Anki. The source keeps the shorthand.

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

You do not need to create IDs. The plugin keeps an internal mapping between blocks and Anki notes, using content hashes and sequence matching across edits, insertions, reorders, and file moves.

If plugin state is lost, the mapping cannot always be rebuilt because Anki notes carry no plugin-authored ID. This can produce duplicate notes; the mapping is stored in the plugin's `data.json`.
