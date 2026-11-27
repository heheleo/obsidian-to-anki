import type { ParsedCard, PersistedState } from '../types';
import { matchFile } from './matcher';

export interface ResolveInput {
	file: string;
	lineStart: number;
	cards: ParsedCard[];
	state: PersistedState;
	generateId(): string;
}

export interface ResolvedCard {
	card: ParsedCard | null;
	cardId: string | null;
	confidence: 'exact' | 'inferred' | 'none';
}

export function resolveCard(input: ResolveInput): ResolvedCard {
	const result = matchFile({
		file: input.file,
		cards: input.cards,
		previous: input.state.files[input.file],
		cardsById: input.state.cards,
		fullyValid: true,
		generateId: () => input.generateId(),
	});

	const assignment = result.assignments.find(
		(candidate) => candidate.card.lineStart === input.lineStart,
	);
	if (assignment) {
		return {
			card: assignment.card,
			cardId: assignment.cardId,
			confidence: assignment.confidence,
		};
	}

	const newCard = result.newCards.find(
		(candidate) => candidate.card.lineStart === input.lineStart,
	);
	if (newCard) {
		return {
			card: newCard.card,
			cardId: newCard.cardId,
			confidence: 'inferred',
		};
	}

	return { card: null, cardId: null, confidence: 'none' };
}
