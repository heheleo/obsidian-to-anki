import type { CardEntry, ParsedCard } from '../types';
import type { Ambiguity, Assignment, NewAssignment } from './matcher';
import { diffFields, tagsChanged, type FieldDiff } from './diff';

export interface PlannedCreate {
	card: ParsedCard;
	cardId: string;
}

export interface PlannedUpdate {
	card: ParsedCard;
	cardId: string;
	fieldDiff: FieldDiff;
	tagsChanged: boolean;
	deckChanged: boolean;
}

export interface SyncPlan {
	creates: PlannedCreate[];
	updates: PlannedUpdate[];
	skipped: number;
	/** Card IDs whose hashes already match the synced state. */
	skippedCards?: string[];
	needsReview: string[];
	modelErrors: Array<{ cardId: string; reason: string }>;
	orphanedIds: string[];
	ambiguous: Ambiguity[];
}

export interface PlanInput {
	assignments: Assignment[];
	newCards: NewAssignment[];
	cardsById: Record<string, CardEntry>;
	orphanedIds: string[];
	ambiguous: Ambiguity[];
}

export function planSync(input: PlanInput): SyncPlan {
	const creates: PlannedCreate[] = input.newCards.map((next) => ({
		card: next.card,
		cardId: next.cardId,
	}));
	const updates: PlannedUpdate[] = [];
	const needsReview: string[] = [];
	const modelErrors: Array<{ cardId: string; reason: string }> = [];
	let skipped = 0;
	const skippedCards: string[] = [];

	for (const assignment of input.assignments) {
		const entry = input.cardsById[assignment.cardId];
		if (!entry) {
			creates.push({
				card: assignment.card,
				cardId: assignment.cardId,
			});
			continue;
		}

		if (entry.status === 'needsReview') {
			needsReview.push(entry.id);
			continue;
		}

		if (entry.noteId === null) {
			creates.push({
				card: assignment.card,
				cardId: entry.id,
			});
			continue;
		}

		if (assignment.card.hash === entry.syncedHash) {
			skipped += 1;
			skippedCards.push(entry.id);
			continue;
		}

		if (assignment.card.model !== entry.model) {
			modelErrors.push({
				cardId: entry.id,
				reason: 'Model changes require deleting the Anki note or the block.',
			});
			continue;
		}

		updates.push({
			card: assignment.card,
			cardId: entry.id,
			fieldDiff: diffFields(assignment.card, entry),
			tagsChanged: tagsChanged(assignment.card, entry),
			deckChanged: assignment.card.deck !== entry.deck,
		});
	}

	return {
		creates,
		updates,
		skipped,
		skippedCards,
		needsReview,
		modelErrors,
		orphanedIds: input.orphanedIds,
		ambiguous: input.ambiguous,
	};
}
