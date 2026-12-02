import type { CardEntry, ParsedCard } from '../src/types';

export function card(
	front: string,
	hash = `h-${front}`,
	overrides: Partial<ParsedCard> = {},
): ParsedCard {
	return {
		file: 'A.md',
		lineStart: 1,
		lineEnd: 5,
		sourceId: null,
		model: 'Basic',
		deck: 'Default',
		tags: [],
		kind: 'normal',
		clozeField: null,
		fieldNames: ['Front', 'Back'],
		fields: { Front: front, Back: 'back' },
		sourceFields: { Front: front, Back: 'back' },
		sourceBody: `Front: ${front}\nBack: back`,
		preview: front,
		hash,
		fieldHashes: { Front: `f-${front}`, Back: 'f-back' },
		...overrides,
	};
}

export function entry(
	id: string,
	noteId: string | null,
	hash: string,
	overrides: Partial<CardEntry> = {},
): CardEntry {
	return {
		id,
		file: 'A.md',
		noteId,
		cardIds: [],
		model: 'Basic',
		deck: 'Default',
		tags: [],
		hash,
		syncedHash: noteId ? hash : null,
		syncedFieldHashes: {},
		syncedTags: [],
		status: noteId ? 'synced' : 'new',
		error: null,
		errorKind: null,
		lastSyncedAt: null,
		preview: '',
		...overrides,
	};
}
