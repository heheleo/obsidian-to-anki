import type { AnkiNote, NoteInput } from '../anki/types';
import { AnkiConnectError } from '../anki/errors';
import type { CardEntry, ErrorKind, ParsedCard, PersistedState } from '../types';
import type { Ambiguity } from './matcher';
import type { PlannedCreate, PlannedUpdate, SyncPlan } from './plan';
import type { SyncAnki } from './anki-adapter';
import { messageOf } from '../utils/errors';
import { runPool } from '../utils/pool';
import { ProgressTracker, type SyncProgress } from './progress';

export type { SyncAnki } from './anki-adapter';

export interface SyncRuntime {
	client: SyncAnki;
	state: PersistedState;
	save(): Promise<void>;
	now(): number;
	concurrency: number;
	recreateMissing: boolean;
	onProgress?: (progress: SyncProgress) => void;
}

export interface SyncOutcome {
	cardId: string;
	action: 'created' | 'updated' | 'skipped' | 'failed' | 'needsReview';
	kind: ErrorKind | null;
}

export interface SyncError {
	cardId: string | null;
	message: string;
	kind: ErrorKind;
	file?: string;
	line?: number;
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
	entries: SyncOutcome[];
}

const CREATE_BATCH_SIZE = 50;

const ERROR_KINDS: Record<string, ErrorKind> = {
	unknownOutcome: 'unknownOutcome',
	conflict: 'conflict',
	editorConflict: 'conflict',
	notFound: 'validation',
	unsupportedCapability: 'unsupported',
	staleSession: 'connection',
	busy: 'connection',
	validationFailed: 'validation',
};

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
		entries: [],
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
	if (!(error instanceof AnkiConnectError) || error.type === null) {
		return 'connection';
	}
	return ERROR_KINDS[error.type] ?? 'connection';
}

function recordFailure(
	result: SyncResult,
	entry: CardEntry,
	kind: ErrorKind,
	message: string,
): void {
	setError(entry, kind, message);
	result.entries.push({
		cardId: entry.id,
		action: kind === 'unknownOutcome' ? 'needsReview' : 'failed',
		kind,
	});
	if (kind === 'unknownOutcome') {
		result.needsReview += 1;
		result.needsReviewIds.push(entry.id);
		return;
	}
	result.failed += 1;
	result.errors.push({
		cardId: entry.id,
		message,
		kind,
		file: entry.file,
	});
}

/** Records a failed card that has no usable local entry to update. */
function recordUnindexedFailure(
	result: SyncResult,
	cardId: string,
	kind: ErrorKind,
	message: string,
): void {
	result.failed += 1;
	result.entries.push({ cardId, action: 'failed', kind });
	result.errors.push({ cardId, message, kind });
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
	result.ambiguous = plan.ambiguous;
	for (const cardId of plan.needsReview) {
		result.entries.push({ cardId, action: 'needsReview', kind: null });
	}
	for (const cardId of plan.skippedCards ?? []) {
		result.entries.push({ cardId, action: 'skipped', kind: null });
	}

	const total = plan.creates.length + plan.updates.length;
	const tracker = new ProgressTracker(total, runtime.onProgress);
	runtime.onProgress?.({
		phase: 'writing',
		done: 0,
		total,
		current: null,
	});

	for (const cardId of plan.orphanedIds) {
		const entry = runtime.state.cards[cardId];
		if (entry) entry.status = 'orphaned';
	}
	for (const modelError of plan.modelErrors) {
		const entry = runtime.state.cards[modelError.cardId];
		if (entry) {
			recordFailure(result, entry, 'modelChange', modelError.reason);
		}
	}

	const deckNames = new Set<string>();
	for (const create of plan.creates) deckNames.add(create.card.deck);
	for (const update of plan.updates) {
		if (update.deckChanged) deckNames.add(update.card.deck);
	}
	try {
		if (plan.creates.length > 0 || plan.updates.length > 0) {
			await runtime.client.ensureSession();
		}
		if (deckNames.size > 0) {
			await runtime.client.ensureDecks([...deckNames]);
		}
	} catch (error) {
		const kind = errorKindOf(error);
		const message = messageOf(error);
		for (const create of plan.creates) {
			const entry = ensureEntry(runtime.state, create.card, create.cardId);
			recordFailure(result, entry, kind, message);
		}
		for (const update of plan.updates) {
			const entry = runtime.state.cards[update.cardId];
			if (entry) recordFailure(result, entry, kind, message);
		}
		await runtime.save();
		return result;
	}

	for (const group of groupCreates(plan.creates).values()) {
		for (let offset = 0; offset < group.length; offset += CREATE_BATCH_SIZE) {
			const chunk = group.slice(offset, offset + CREATE_BATCH_SIZE);
			const entries = chunk.map((create) =>
				ensureEntry(runtime.state, create.card, create.cardId),
			);

			try {
				const items = await runtime.client.createNotes(
					chunk.map((create) => noteInput(create.card)),
				);
				const byIndex = new Map(items.map((item) => [item.index, item]));
				for (const [index, create] of chunk.entries()) {
					const entry = entries[index]!;
					const item = byIndex.get(index);
					if (!item?.result) {
						const message =
							item?.error?.message ?? 'Anki did not return a result';
						recordFailure(result, entry, 'validation', message);
						continue;
					}
					entry.noteId = item.result.noteId;
					entry.cardIds = [...item.result.cardIds];
					setSynced(entry, create.card, runtime.now());
					result.created += 1;
					result.entries.push({
						cardId: create.cardId,
						action: 'created',
						kind: null,
					});
				}
				await runtime.save();
			} catch (error) {
				const kind = errorKindOf(error);
				const message = messageOf(error);
				for (const entry of entries) {
					recordFailure(result, entry, kind, message);
				}
				await runtime.save();
			}
			for (const create of chunk) {
				tracker.advance({
					preview: create.card.preview,
					deck: create.card.deck,
				});
			}
		}
	}

	await runPool(plan.updates, runtime.concurrency, async (update) => {
		try {
			await syncUpdate(update, runtime, result);
		} finally {
			tracker.advance({
				preview: update.card.preview,
				deck: update.card.deck,
			});
		}
	});
	await runtime.save();

	return result;
}

async function recreateMissingNote(
	update: PlannedUpdate,
	runtime: SyncRuntime,
	entry: CardEntry,
	result: SyncResult,
): Promise<void> {
	try {
		const items = await runtime.client.createNotes([noteInput(update.card)]);
		const item = items.find((candidate) => candidate.index === 0);
		if (!item?.result) {
			throw new AnkiConnectError('Anki did not return a result', {
				type: 'validationFailed',
			});
		}
		entry.noteId = item.result.noteId;
		entry.cardIds = [...item.result.cardIds];
		setSynced(entry, update.card, runtime.now());
		result.created += 1;
		result.entries.push({
			cardId: update.cardId,
			action: 'created',
			kind: null,
		});
	} catch (error) {
		recordFailure(result, entry, errorKindOf(error), messageOf(error));
	}
}

async function moveNoteCards(
	cardIds: string[],
	deck: string,
	runtime: SyncRuntime,
): Promise<void> {
	if (cardIds.length === 0) {
		throw new AnkiConnectError('No Anki card IDs available for a deck move', {
			type: 'invalidState',
		});
	}
	const moved = await runtime.client.moveCards(cardIds, deck);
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

async function syncUpdate(
	update: PlannedUpdate,
	runtime: SyncRuntime,
	result: SyncResult,
): Promise<void> {
	const entry = runtime.state.cards[update.cardId];
	if (!entry) {
		recordUnindexedFailure(
			result,
			update.cardId,
			'validation',
			'Missing local card state',
		);
		return;
	}
	if (!entry.noteId) {
		recordUnindexedFailure(
			result,
			update.cardId,
			'validation',
			'Card has no Anki note',
		);
		return;
	}

	const sourceFields = update.card.ankiFields ?? update.card.fields;
	const fields: Record<string, string> = {};
	for (const name of update.fieldDiff.changedNames) {
		fields[name] = sourceFields[name] ?? update.card.fields[name] ?? '';
	}
	for (const name of update.fieldDiff.removedNames) fields[name] = '';
	const hasFields = Object.keys(fields).length > 0;
	const patch: { fields?: Record<string, string>; tags?: string[] } = {};
	if (hasFields) patch.fields = fields;
	if (update.tagsChanged) patch.tags = [...update.card.tags];

	if (!hasFields && !update.tagsChanged) {
		try {
			if (update.deckChanged) {
				await moveNoteCards(entry.cardIds, update.card.deck, runtime);
				result.updated += 1;
				result.entries.push({
					cardId: update.cardId,
					action: 'updated',
					kind: null,
				});
			} else {
				result.skipped += 1;
				result.entries.push({
					cardId: update.cardId,
					action: 'skipped',
					kind: null,
				});
			}
			setSynced(entry, update.card, runtime.now());
		} catch (error) {
			recordFailure(result, entry, errorKindOf(error), messageOf(error));
		}
		return;
	}

	try {
		let note: AnkiNote;
		try {
			note = await runtime.client.updateNote(entry.noteId, patch);
		} catch (error) {
			if (
				error instanceof AnkiConnectError &&
				error.type === 'notFound' &&
				runtime.recreateMissing
			) {
				await recreateMissingNote(update, runtime, entry, result);
				return;
			}
			throw error;
		}

		if (update.deckChanged) {
			const cardIds = note.cardIds.length > 0 ? note.cardIds : entry.cardIds;
			await moveNoteCards(cardIds, update.card.deck, runtime);
		}
		setSynced(entry, update.card, runtime.now());
		result.updated += 1;
		result.entries.push({
			cardId: update.cardId,
			action: 'updated',
			kind: null,
		});
	} catch (error) {
		recordFailure(result, entry, errorKindOf(error), messageOf(error));
	}
}
