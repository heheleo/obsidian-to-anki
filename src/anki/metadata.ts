import type { AnkiClient } from './client';
import type { AnkiNoteType } from './types';
import type { CachedNoteType, PersistedState } from '../types';

function clozeFieldOf(noteType: AnkiNoteType): string | null {
	if (noteType.kind !== 'cloze') return null;
	const fields = noteType.fields.map((field) => field.name);
	for (const template of noteType.templates) {
		const match = /{{cloze:([^}]+)}}/.exec(
			`${template.question}\n${template.answer}`,
		);
		const field = match?.[1]?.trim();
		if (field && fields.includes(field)) return field;
	}
	if (fields.includes('Text')) return 'Text';
	return fields[0] ?? null;
}

export async function refreshMetadata(
	client: AnkiClient,
	state: PersistedState,
): Promise<void> {
	const summaries = await client.listNoteTypes();
	const noteTypes: Record<string, CachedNoteType> = {};
	await Promise.all(
		summaries.map(async (summary) => {
			const noteType = await client.getNoteType(summary.name);
			noteTypes[noteType.name] = {
				id: noteType.id,
				name: noteType.name,
				kind: noteType.kind,
				fields: noteType.fields.map((field) => field.name),
				clozeField: clozeFieldOf(noteType),
			};
		}),
	);

	const decks = await client.listDecks();
	state.noteTypes = noteTypes;
	state.decks = Object.fromEntries(
		decks.map((deck) => [
			deck.name,
			{ id: deck.id, name: deck.name, kind: deck.kind },
		]),
	);
	state.metadataUpdatedAt = Date.now();
}
