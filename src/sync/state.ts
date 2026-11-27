import type {
	CardEntry,
	CardStatus,
	CachedDeck,
	CachedNoteType,
	ErrorKind,
	FileEntry,
	PersistedState,
} from '../types';

const STATUSES = new Set<CardStatus>([
	'new',
	'modified',
	'synced',
	'error',
	'needsReview',
	'orphaned',
]);

const ERROR_KINDS = new Set<ErrorKind>([
	'validation',
	'connection',
	'conflict',
	'unknownOutcome',
	'modelChange',
	'unsupported',
]);

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function stringArray(value: unknown): string[] | null {
	if (!Array.isArray(value)) return null;
	if (!value.every((item) => typeof item === 'string')) return null;
	return [...value];
}

function stringRecord(value: unknown): Record<string, string> | null {
	if (!isRecord(value)) return null;
	const result: Record<string, string> = {};
	for (const [key, item] of Object.entries(value)) {
		if (typeof item !== 'string') return null;
		result[key] = item;
	}
	return result;
}

function normalizeFile(value: unknown, path: string): FileEntry | null {
	if (!isRecord(value)) return null;
	const order = stringArray(value.order);
	const hashes = stringArray(value.hashes);
	if (!order || !hashes) return null;
	if (typeof value.mtime !== 'number' || typeof value.size !== 'number') {
		return null;
	}
	return {
		path,
		mtime: value.mtime,
		size: value.size,
		order,
		hashes,
		...(value.partial === true ? { partial: true } : {}),
	};
}

function normalizeCard(value: unknown): CardEntry | null {
	if (!isRecord(value)) return null;
	if (
		typeof value.id !== 'string' ||
		typeof value.file !== 'string' ||
		typeof value.model !== 'string' ||
		typeof value.deck !== 'string' ||
		typeof value.hash !== 'string' ||
		typeof value.preview !== 'string'
	) {
		return null;
	}
	const cardIds = stringArray(value.cardIds);
	const tags = stringArray(value.tags);
	const syncedTags = stringArray(value.syncedTags);
	const syncedFieldHashes = stringRecord(value.syncedFieldHashes);
	if (!cardIds || !tags || !syncedTags || !syncedFieldHashes) return null;
	if (value.noteId !== null && typeof value.noteId !== 'string') return null;
	if (value.syncedHash !== null && typeof value.syncedHash !== 'string') {
		return null;
	}
	if (value.lastSyncedAt !== null && typeof value.lastSyncedAt !== 'number') {
		return null;
	}
	if (value.error !== null && typeof value.error !== 'string') return null;
	if (!STATUSES.has(value.status as CardStatus)) return null;
	if (
		value.errorKind !== null &&
		!ERROR_KINDS.has(value.errorKind as ErrorKind)
	) {
		return null;
	}
	return {
		id: value.id,
		file: value.file,
		noteId: value.noteId,
		cardIds,
		model: value.model,
		deck: value.deck,
		tags,
		hash: value.hash,
		syncedHash: value.syncedHash,
		syncedFieldHashes,
		syncedTags,
		status: value.status as CardStatus,
		error: value.error,
		errorKind: (value.errorKind as ErrorKind | null) ?? null,
		lastSyncedAt: value.lastSyncedAt,
		preview: value.preview,
	};
}

function normalizeNoteType(value: unknown): CachedNoteType | null {
	if (!isRecord(value) || typeof value.name !== 'string') return null;
	if (value.kind !== 'normal' && value.kind !== 'cloze') return null;
	const fields = stringArray(value.fields);
	if (!fields) return null;
	if (typeof value.id !== 'string') return null;
	if (value.clozeField !== null && typeof value.clozeField !== 'string') {
		return null;
	}
	return {
		id: value.id,
		name: value.name,
		kind: value.kind,
		fields,
		clozeField: value.clozeField,
	};
}

function normalizeDeck(value: unknown): CachedDeck | null {
	if (!isRecord(value) || typeof value.name !== 'string') return null;
	if (typeof value.id !== 'string') return null;
	if (value.kind !== 'normal' && value.kind !== 'filtered') return null;
	return { id: value.id, name: value.name, kind: value.kind };
}

export function createEmptyState(): PersistedState {
	return {
		version: 1,
		configRevision: 0,
		files: {},
		cards: {},
		noteTypes: {},
		decks: {},
		metadataUpdatedAt: null,
	};
}

export function normalizeState(raw: unknown): PersistedState {
	if (
		!isRecord(raw) ||
		raw.version !== 1 ||
		!isRecord(raw.files) ||
		!isRecord(raw.cards)
	) {
		return createEmptyState();
	}

	const state = createEmptyState();
	state.configRevision =
		typeof raw.configRevision === 'number' &&
		Number.isFinite(raw.configRevision) &&
		raw.configRevision >= 0
			? Math.trunc(raw.configRevision)
			: 0;
	state.metadataUpdatedAt =
		typeof raw.metadataUpdatedAt === 'number' ? raw.metadataUpdatedAt : null;

	for (const [path, value] of Object.entries(raw.files)) {
		const file = normalizeFile(value, path);
		if (file) state.files[path] = file;
	}
	for (const [id, value] of Object.entries(raw.cards)) {
		const card = normalizeCard(value);
		if (card) state.cards[id] = card;
	}
	if (isRecord(raw.noteTypes)) {
		for (const [name, value] of Object.entries(raw.noteTypes)) {
			const noteType = normalizeNoteType(value);
			if (noteType) state.noteTypes[name] = noteType;
		}
	}
	if (isRecord(raw.decks)) {
		for (const [name, value] of Object.entries(raw.decks)) {
			const deck = normalizeDeck(value);
			if (deck) state.decks[name] = deck;
		}
	}

	return state;
}
