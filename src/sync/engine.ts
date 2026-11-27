import type { AnkiClient } from '../anki/client';
import { AnkiConnectError } from '../anki/errors';
import type {
	AnkiNote,
	CardMoveItem,
	NoteCreationItem,
	NoteDeleteItem,
	NoteInput,
} from '../anki/types';
import type { PluginSettings } from '../settings';
import type {
	CardEntry,
	ErrorKind,
	ParsedCard,
	PersistedState,
} from '../types';
import type { Ambiguity } from './matcher';
import type { PlannedCreate, PlannedUpdate, SyncPlan } from './plan';
import { runPool } from '../utils/pool';

export interface SyncAnki {
	ensureSession(): Promise<void>;
	ensureDecks(names: string[], createMissing: boolean): Promise<void>;
	createNotes(notes: NoteInput[]): Promise<NoteCreationItem[]>;
	updateNote(
		id: string,
		patch: { fields?: Record<string, string>; tags?: string[] },
	): Promise<AnkiNote>;
	moveCards(ids: string[], deck: string): Promise<CardMoveItem[]>;
	deleteNotes(ids: string[]): Promise<NoteDeleteItem[]>;
}

export interface SyncProgress {
	phase: string;
	completed: number;
	total: number;
}

export interface SyncRuntime {
	client: SyncAnki;
	state: PersistedState;
	save(): Promise<void>;
	now(): number;
	concurrency: number;
	progress(event: SyncProgress): void;
	recreateMissing?: boolean;
}

export interface SyncError {
	cardId: string | null;
	message: string;
}

export interface SyncResult {
	created: number;
	updated: number;
	skipped: number;
	failed: number;
	needsReview: number;
	needsReviewIds: string[];
	orphaned: number;
	ambiguous: Ambiguity[];
	errors: SyncError[];
}

function emptyResult(): SyncResult {
	return {
		created: 0,
		updated: 0,
		skipped: 0,
		failed: 0,
		needsReview: 0,
		needsReviewIds: [],
		orphaned: 0,
		ambiguous: [],
		errors: [],
	};
}

function ensureEntry(
	state: PersistedState,
	card: ParsedCard,
	cardId: string,
): CardEntry {
	const existing = state.cards[cardId];
	if (existing) return existing;
	const entry: CardEntry = {
		id: cardId,
		file: card.file,
		noteId: null,
		cardIds: [],
		model: card.model,
		deck: card.deck,
		tags: [...card.tags],
		hash: card.hash,
		syncedHash: null,
		syncedFieldHashes: {},
		syncedTags: [],
		status: 'new',
		error: null,
		errorKind: null,
		lastSyncedAt: null,
		preview: card.preview,
	};
	state.cards[cardId] = entry;
	return entry;
}

function noteInput(card: ParsedCard): NoteInput {
	return {
		noteType: { name: card.model },
		deck: { name: card.deck },
		fields: { ...(card.ankiFields ?? card.fields) },
		tags: [...card.tags],
	};
}

function setError(
	entry: CardEntry,
	kind: ErrorKind,
	message: string,
): void {
	entry.status = kind === 'unknownOutcome' ? 'needsReview' : 'error';
	entry.errorKind = kind;
	entry.error = message;
}

function setSynced(entry: CardEntry, card: ParsedCard, now: number): void {
	entry.hash = card.hash;
	entry.syncedHash = card.hash;
	entry.syncedFieldHashes = { ...card.fieldHashes };
	entry.syncedTags = [...card.tags];
	entry.tags = [...card.tags];
	entry.deck = card.deck;
	entry.status = 'synced';
	entry.error = null;
	entry.errorKind = null;
	entry.lastSyncedAt = now;
}

function errorKindOf(error: unknown): ErrorKind {
	if (error instanceof AnkiConnectError) {
		if (error.type === 'unknownOutcome') return 'unknownOutcome';
		if (error.type === 'conflict' || error.type === 'editorConflict') {
			return 'conflict';
		}
		if (error.type === 'notFound') return 'validation';
		if (error.type === 'unsupportedCapability') return 'unsupported';
		if (error.type === 'staleSession' || error.type === 'busy') {
			return 'connection';
		}
		if (error.type === 'validationFailed') return 'validation';
		return 'connection';
	}
	return 'connection';
}

function errorMessageOf(error: unknown): string {
	return error instanceof Error ? error.message : String(error);
}

function groupCreates(
	creates: PlannedCreate[],
): Map<string, PlannedCreate[]> {
	const groups = new Map<string, PlannedCreate[]>();
	for (const create of creates) {
		const key = `${create.card.model}\u0000${create.card.deck}`;
		const group = groups.get(key);
		if (group) group.push(create);
		else groups.set(key, [create]);
	}
	return groups;
}

export async function executePlan(
	plan: SyncPlan,
	runtime: SyncRuntime,
): Promise<SyncResult> {
	const result = emptyResult();
	result.skipped = plan.skipped;
	result.needsReview = plan.needsReview.length;
	result.needsReviewIds = [...plan.needsReview];
	result.orphaned = plan.orphanedIds.length;
	result.ambiguous = [...plan.ambiguous];

	for (const cardId of plan.orphanedIds) {
		const entry = runtime.state.cards[cardId];
		if (entry) entry.status = 'orphaned';
	}
	for (const modelError of plan.modelErrors) {
		const entry = runtime.state.cards[modelError.cardId];
		if (entry) {
			setError(entry, 'modelChange', modelError.reason);
			result.failed += 1;
			result.errors.push({
				cardId: entry.id,
				message: modelError.reason,
			});
		}
	}

	const deckNames = new Set<string>();
	for (const create of plan.creates) deckNames.add(create.card.deck);
	for (const update of plan.updates) {
		if (update.deckChanged) deckNames.add(update.card.deck);
	}
	try {
		await runtime.client.ensureSession();
		if (deckNames.size > 0) {
			await runtime.client.ensureDecks([...deckNames], true);
		}
	} catch (error) {
		const kind = errorKindOf(error);
		const message = errorMessageOf(error);
		for (const create of plan.creates) {
			const entry = ensureEntry(runtime.state, create.card, create.cardId);
			setError(entry, kind, message);
			result.failed += 1;
			result.errors.push({ cardId: create.cardId, message });
		}
		for (const update of plan.updates) {
			const entry = runtime.state.cards[update.cardId];
			if (entry) setError(entry, kind, message);
			result.failed += 1;
			result.errors.push({ cardId: update.cardId, message });
		}
		await runtime.save();
		return result;
	}

	const totalCreates = plan.creates.length;
	let processedCreates = 0;
	for (const group of groupCreates(plan.creates).values()) {
		for (let offset = 0; offset < group.length; offset += 50) {
			const chunk = group.slice(offset, offset + 50);
			const entries = chunk.map((create) =>
				ensureEntry(runtime.state, create.card, create.cardId),
			);

			try {
				const items = await runtime.client.createNotes(
					chunk.map((create) => noteInput(create.card)),
				);
				for (const [index, create] of chunk.entries()) {
					const entry = entries[index]!;
					const item = items.find((candidate) => candidate.index === index);
					if (!item || item.error) {
						setError(
							entry,
							'validation',
							item?.error?.message ?? 'Anki did not return a result',
						);
						result.failed += 1;
						result.errors.push({
							cardId: create.cardId,
							message: entry.error ?? 'Anki did not return a result',
						});
						continue;
					}
					if (!item.result) continue;
					entry.noteId = item.result.noteId;
					entry.cardIds = [...item.result.cardIds];
					setSynced(entry, create.card, runtime.now());
					result.created += 1;
				}
				await runtime.save();
			} catch (error) {
				const kind = errorKindOf(error);
				const message = errorMessageOf(error);
				for (const entry of entries) {
					setError(entry, kind, message);
				}
				if (kind === 'unknownOutcome') {
					result.needsReview += chunk.length;
					for (const entry of entries) result.needsReviewIds.push(entry.id);
				} else {
					result.failed += chunk.length;
					for (const create of chunk) {
						result.errors.push({ cardId: create.cardId, message });
					}
				}
				await runtime.save();
			}

			processedCreates += chunk.length;
			runtime.progress({
				phase: 'create',
				completed: processedCreates,
				total: totalCreates,
			});
		}
	}

	let processedUpdates = 0;
	const totalUpdates = plan.updates.length;
	await runPool(plan.updates, runtime.concurrency, async (update) => {
		await syncUpdate(update, runtime, result);
		processedUpdates += 1;
		runtime.progress({
			phase: 'update',
			completed: processedUpdates,
			total: totalUpdates,
		});
	});
	await runtime.save();

	return result;
}

async function syncUpdate(
	update: PlannedUpdate,
	runtime: SyncRuntime,
	result: SyncResult,
): Promise<void> {
	const entry = runtime.state.cards[update.cardId];
	if (!entry) {
		result.failed += 1;
		result.errors.push({
			cardId: update.cardId,
			message: 'Missing local card state',
		});
		return;
	}
	if (!entry.noteId) {
		result.failed += 1;
		result.errors.push({
			cardId: update.cardId,
			message: 'Card has no Anki note',
		});
		return;
	}

	const sourceFields = update.card.ankiFields ?? update.card.fields;
	const fields: Record<string, string> = {};
	for (const name of update.fieldDiff.changedNames) {
		fields[name] = sourceFields[name] ?? update.card.fields[name] ?? '';
	}
	for (const name of update.fieldDiff.removedNames) fields[name] = '';
	const patch: { fields?: Record<string, string>; tags?: string[] } = {};
	if (Object.keys(fields).length > 0) patch.fields = fields;
	if (update.tagsChanged) patch.tags = [...update.card.tags];

	try {
		let note: AnkiNote;
		try {
			note = await runtime.client.updateNote(entry.noteId, patch);
		} catch (error) {
			if (
				error instanceof AnkiConnectError &&
				error.type === 'notFound' &&
				runtime.recreateMissing !== false
			) {
				try {
					const created = await runtime.client.createNotes([
						noteInput(update.card),
					]);
					const item = created.find((candidate) => candidate.index === 0);
					if (!item?.result) {
						throw new AnkiConnectError('Anki did not return a result', {
							type: 'validationFailed',
						});
					}
					entry.noteId = item.result.noteId;
					entry.cardIds = [...item.result.cardIds];
					setSynced(entry, update.card, runtime.now());
					result.created += 1;
				} catch (recreateError) {
					const recreateKind = errorKindOf(recreateError);
					setError(entry, recreateKind, errorMessageOf(recreateError));
					if (recreateKind === 'unknownOutcome') {
						result.needsReview += 1;
					} else {
						result.failed += 1;
						result.errors.push({
							cardId: update.cardId,
							message: errorMessageOf(recreateError),
						});
					}
				}
				return;
			}
			throw error;
		}

		if (update.deckChanged) {
			const cardIds = note.cardIds.length > 0 ? note.cardIds : entry.cardIds;
			const moved = await runtime.client.moveCards(cardIds, update.card.deck);
			const failed = moved.find((item) => item.error);
			if (failed?.error) {
				throw new AnkiConnectError(failed.error.message, {
					code: failed.error.code,
					type:
						typeof failed.error.data?.['type'] === 'string'
							? failed.error.data['type']
							: 'moveFailed',
				});
			}
		}
		setSynced(entry, update.card, runtime.now());
		result.updated += 1;
	} catch (error) {
		const kind = errorKindOf(error);
		setError(entry, kind, errorMessageOf(error));
		if (kind === 'unknownOutcome') {
			result.needsReview += 1;
			result.needsReviewIds.push(update.cardId);
		} else {
			result.failed += 1;
			result.errors.push({
				cardId: update.cardId,
				message: errorMessageOf(error),
			});
		}
	}
}

export function createSyncAnki(
	client: AnkiClient,
	settings: PluginSettings,
): SyncAnki {
	return {
		async ensureSession() {
			if (client.cachedSession === null) await client.connect();
		},
		async ensureDecks(names, createMissing) {
			if (names.length === 0) return;
			const existing = new Set((await client.listDecks()).map((deck) => deck.name));
			for (const name of names) {
				if (existing.has(name)) continue;
				if (!createMissing || !settings.createMissingDecks) {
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
		deleteNotes: (ids) => client.deleteNotes(ids),
	};
}
