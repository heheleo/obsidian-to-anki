import type { CardEntry, ParsedCard } from '../types';

export interface FieldDiff {
	changedNames: string[];
	removedNames: string[];
}

export function diffFields(card: ParsedCard, entry: CardEntry): FieldDiff {
	const changedNames: string[] = [];
	const removedNames: string[] = [];

	for (const [field, hash] of Object.entries(card.fieldHashes)) {
		if (hash !== entry.syncedFieldHashes[field]) changedNames.push(field);
	}

	for (const field of Object.keys(entry.syncedFieldHashes)) {
		if (!(field in card.fields)) removedNames.push(field);
	}

	return { changedNames, removedNames };
}

export function tagsChanged(card: ParsedCard, entry: CardEntry): boolean {
	const next = new Set(card.tags);
	const previous = new Set(entry.syncedTags);
	if (next.size !== previous.size) return true;
	for (const tag of next) {
		if (!previous.has(tag)) return true;
	}
	return false;
}
