import type { CardEntry, ParsedCard } from '../types';

export interface FieldDiff {
	changed: Record<string, string>;
	changedNames: string[];
	removedNames: string[];
}

export function diffFields(card: ParsedCard, entry: CardEntry): FieldDiff {
	const changed: Record<string, string> = {};
	const changedNames: string[] = [];
	const removedNames: string[] = [];

	for (const [field, value] of Object.entries(card.fields)) {
		if (card.fieldHashes[field] !== entry.syncedFieldHashes[field]) {
			changed[field] = value;
			changedNames.push(field);
		}
	}

	for (const field of Object.keys(entry.syncedFieldHashes)) {
		if (!(field in card.fields)) removedNames.push(field);
	}

	return { changed, changedNames, removedNames };
}

export function tagsChanged(card: ParsedCard, entry: CardEntry): boolean {
	const next = [...card.tags].sort();
	const previous = [...entry.syncedTags].sort();
	if (next.length !== previous.length) return true;
	return next.some((tag, index) => tag !== previous[index]);
}
