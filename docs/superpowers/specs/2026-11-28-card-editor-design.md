# Card editor modal design

## Intent

Make editing an `anki` block practical from the inline card. An **Edit** button opens a modal with one textarea per card field and a live Obsidian Markdown/MathJax preview of the focused field. Saving rewrites only that block body in the note; syncing remains explicit.

## Decisions

- Edit all fields for the card's note type, not metadata (`model`, `deck`, `tags`).
- Show **source** field values. Cloze editing uses `{Canberra}` shorthand, not compiled `{{c1::...}}`.
- Preview the focused field through Obsidian's `MarkdownRenderer`.
- Save with an explicit **Save** button. It writes the block body and does not call Anki; the user syncs afterward.
- Preserve the YAML block's existing metadata keys and order by parsing the body, replacing only field values, and stringifying it.
- Write only the block body between the fences. The UUID comment is untouched.
- Use the open editor buffer when the note is open, otherwise `vault.process`.
- Validate the fence lines before writing; refuse stale ranges.
- Add the new writer to the read-only guard allowlist.

## Non-goals

- Editing `deck`, `model`, `tags`, frontmatter, or the UUID comment.
- Auto-sync after save.
- Rich-text/WYSIWYG editing.
- Preserving YAML comments or exact quoting; stringify may reformat the block body.

## Risks

- A malformed field name cannot be introduced because the editor only edits known fields.
- Multiline values rely on the `yaml` serializer.
- A file changed between opening and saving can move the block; the writer validates the fences and refuses.
