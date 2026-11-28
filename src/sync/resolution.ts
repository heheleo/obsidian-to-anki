import type { ParsedCard, PersistedState } from '../types';

export interface ResolveInput {
	file: string;
	lineStart: number;
	cards: ParsedCard[];
	state: PersistedState;
}

export interface ResolvedCard {
	card: ParsedCard | null;
	cardId: string | null;
}

export function resolveCard(input: ResolveInput): ResolvedCard {
	const card = input.cards.find(
		(candidate) => candidate.lineStart === input.lineStart,
	);
	if (!card) return { card: null, cardId: null };
	if (card.sourceId && input.state.cards[card.sourceId]) {
		return { card, cardId: card.sourceId };
	}
	return { card, cardId: null };
}
