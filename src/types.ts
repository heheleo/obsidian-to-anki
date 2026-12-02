export type NoteTypeKind = 'normal' | 'cloze';

export type CardStatus =
	| 'new'
	| 'modified'
	| 'synced'
	| 'error'
	| 'needsReview'
	| 'orphaned';

/** `modified` is computed from hashes and is never persisted. */
export type PersistedStatus = Exclude<CardStatus, 'modified'>;

export type ErrorKind =
	| 'validation'
	| 'connection'
	| 'conflict'
	| 'unknownOutcome'
	| 'modelChange'
	| 'unsupported';

export interface CachedNoteType {
	id: string;
	name: string;
	kind: NoteTypeKind;
	fields: string[];
	clozeField: string | null;
}

export interface CachedDeck {
	id: string;
	name: string;
	kind: 'normal' | 'filtered';
}

export interface FileEntry {
	path: string;
	mtime: number;
	size: number;
}

export interface CardEntry {
	id: string;
	file: string;
	noteId: string | null;
	cardIds: string[];
	model: string;
	deck: string;
	tags: string[];
	hash: string;
	syncedHash: string | null;
	syncedFieldHashes: Record<string, string>;
	syncedTags: string[];
	status: PersistedStatus;
	error: string | null;
	errorKind: ErrorKind | null;
	lastSyncedAt: number | null;
	preview: string;
}

export interface PersistedState {
	version: 1;
	configRevision: number;
	files: Record<string, FileEntry>;
	cards: Record<string, CardEntry>;
	noteTypes: Record<string, CachedNoteType>;
	decks: Record<string, CachedDeck>;
	metadataUpdatedAt: number | null;
}

export interface CardDraft {
	file: string;
	lineStart: number;
	lineEnd: number;
	sourceId: string | null;
	model: string;
	deck: string;
	tags: string[];
	kind: NoteTypeKind;
	clozeField: string | null;
	fieldNames: string[];
	fields: Record<string, string>;
	sourceFields: Record<string, string>;
	sourceBody: string;
	preview: string;
}

export interface ParsedCard extends CardDraft {
	hash: string;
	fieldHashes: Record<string, string>;
	/** HTML fields for Anki; source fields stay Markdown. */
	ankiFields?: Record<string, string>;
}
