import type { CardEntry } from '../types';

export function retryableFilePaths(
	cards: Record<string, CardEntry>,
): Set<string> {
	return new Set(
		Object.values(cards)
			.filter(
				(card) =>
					card.status === 'error' && card.errorKind !== 'modelChange',
			)
			.map((card) => card.file),
	);
}
