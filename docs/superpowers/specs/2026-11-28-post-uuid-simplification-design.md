# Post-UUID simplification design

## Intent

The embedded-UUID rewrite is merged. Remove the legacy identity path so the plugin has one identity model: every synced block has a UUID, and the UUID is the only key used to find its Anki note.

## Decisions

- **Remove automatic migration of pre-UUID notes.** A block without a UUID gets a fresh UUID and comment before sync. It is never matched to an old state entry by hash or preview, so an old note without a comment can produce a new Anki note.
- **Add a settings control: Reset card index.** With confirmation, it clears `state.cards` and `state.files`; settings, cached note types, and decks stay. The next sync rebuilds a fresh mapping.
- **Shrink state.** `FileEntry` becomes `{path, mtime, size}`. Remove `order` and `hashes`. `CardEntry.preview` stays for the orphan-cleanup display, not identity.
- **Explicit-only matcher.** Match a parsed `sourceId` to `state.cards[sourceId]`, or create a new card under that ID. Detect same-file and cross-file duplicate IDs. Orphans are state cards whose file was parsed without that ID, or whose file disappeared.
- **No transfers or similarity code.** Moves are explicit: the UUID appears in the new file; the state entry's `file` is updated. Missing files are orphaned unless their card IDs appear in another parsed file.
- **Missing IDs are generated fresh.** The sync path writes UUIDs for blocks that lack them, then reparses and matches. The **Embed card identifiers** command uses the same path.
- **Reset clears state, not settings.** This is the approved scope.

## Non-goals

- Deleting Anki notes on reset.
- Preserving old notes that have no UUID.
- Removing `preview` or changing orphan cleanup.
- Changing planning, execution, or AnkiConnect behavior.

## Risks

- A user who resets the index and resyncs will create new Anki notes for existing blocks. The confirmation must say so.
- A block with a deleted comment gets a new UUID and a new Anki note; this is accepted and documented.
- Removing `FileEntry.order/hashes` relies on `CardEntry.file` for orphan detection.
