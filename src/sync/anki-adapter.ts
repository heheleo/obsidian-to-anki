import type { AnkiClient } from '../anki/client';
import { AnkiConnectError } from '../anki/errors';
import type {
	AnkiNote,
	CardMoveItem,
	NoteCreationItem,
	NoteInput,
} from '../anki/types';
import type { PluginSettings } from '../settings';

export interface SyncAnki {
	ensureSession(): Promise<void>;
	ensureDecks(names: string[]): Promise<void>;
	createNotes(notes: NoteInput[]): Promise<NoteCreationItem[]>;
	updateNote(
		id: string,
		patch: { fields?: Record<string, string>; tags?: string[] },
	): Promise<AnkiNote>;
	moveCards(ids: string[], deck: string): Promise<CardMoveItem[]>;
}

export function createSyncAnki(
	client: AnkiClient,
	settings: PluginSettings,
): SyncAnki {
	return {
		async ensureSession() {
			if (client.cachedSession === null) await client.connect();
		},
		async ensureDecks(names) {
			if (names.length === 0) return;
			const existing = new Set((await client.listDecks()).map((deck) => deck.name));
			for (const name of names) {
				if (existing.has(name)) continue;
				if (!settings.createMissingDecks) {
					throw new AnkiConnectError(`Deck "${name}" does not exist`, {
						type: 'notFound',
					});
				}
				await client.createDeck(name);
			}
		},
		createNotes: (notes) =>
			client.createNotes(
				notes.map((note) => ({
					...note,
					duplicates: { allow: settings.allowDuplicates },
				})),
			),
		updateNote: (id, patch) => client.updateNote(id, patch),
		moveCards: (ids, deck) => client.moveCards(ids, deck),
	};
}
