import { Notice, type App } from 'obsidian';
import type { AnkiClient } from '../anki/client';
import type { PersistedState } from '../types';
import { OrphanCleanupModal } from './report-modal';

export interface OrphanCleanupOptions {
	app: App;
	state: PersistedState;
	client: AnkiClient;
	save(): Promise<void>;
	changed(): void;
}

export function openOrphanCleanup(options: OrphanCleanupOptions): void {
	const entries = Object.values(options.state.cards).filter(
		(card) => card.status === 'orphaned' && card.noteId !== null,
	);
	if (entries.length === 0) {
		new Notice('No orphaned cards');
		return;
	}

	new OrphanCleanupModal(options.app, entries, async (selected) => {
		const noteIds = selected.flatMap((entry) =>
			entry.noteId === null ? [] : [entry.noteId],
		);
		await options.client.connect();
		const items = await options.client.deleteNotes(noteIds);
		const byIndex = new Map(items.map((item) => [item.index, item]));
		let failed = 0;
		for (const [index, entry] of selected.entries()) {
			const item = byIndex.get(index);
			if (item && !item.error) {
				delete options.state.cards[entry.id];
			} else {
				failed += 1;
			}
		}
		await options.save();
		options.changed();
		if (failed > 0) {
			new Notice(`${failed} orphaned note(s) could not be deleted`);
		}
	}).open();
}
