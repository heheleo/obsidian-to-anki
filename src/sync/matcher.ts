import type { CardEntry, FileEntry, ParsedCard, PersistedState } from '../types';

export interface Assignment {
	card: ParsedCard;
	cardId: string;
	confidence: 'exact' | 'inferred';
}

export interface NewAssignment {
	card: ParsedCard;
	cardId: string;
}

export interface Ambiguity {
	file: string;
	lineStart: number;
	reason: string;
}

export interface Transfer {
	cardId: string;
	fromFile: string;
	toFile: string;
}

export interface MatchFileInput {
	file: string;
	cards: ParsedCard[];
	previous?: FileEntry;
	cardsById: Record<string, CardEntry>;
	fullyValid: boolean;
	generateId(): string;
}

export interface MatchFileResult {
	assignments: Assignment[];
	newCards: NewAssignment[];
	orphanedIds: string[];
	ambiguous: Ambiguity[];
	nextFile: FileEntry;
}

export interface MatchVaultInput {
	files: Array<{ file: string; cards: ParsedCard[]; fullyValid: boolean }>;
	state: PersistedState;
	generateId(): string;
	/** All Markdown paths currently in the vault, including untouched files. */
	currentPaths?: string[];
}

export interface MatchVaultResult {
	files: Record<string, MatchFileResult>;
	transfers: Transfer[];
	orphanedIds: string[];
	ambiguous: Ambiguity[];
}

interface OldItem {
	cardId: string;
	hash: string;
	index: number;
}

function tokens(value: string): Set<string> {
	const normalized = value.toLowerCase().replace(/\s+/g, ' ').trim();
	if (normalized.length === 0) return new Set();
	if (normalized.length === 1) return new Set([normalized]);
	const result = new Set<string>();
	for (let i = 0; i < normalized.length - 1; i += 1) {
		result.add(normalized.slice(i, i + 2));
	}
	return result;
}

function similarity(left: string, right: string): number {
	const a = tokens(left);
	const b = tokens(right);
	if (a.size === 0 || b.size === 0) return 0;
	let intersection = 0;
	for (const token of a) {
		if (b.has(token)) intersection += 1;
	}
	return (2 * intersection) / (a.size + b.size);
}

function oldItems(input: MatchFileInput): OldItem[] {
	if (!input.previous) return [];
	const result: OldItem[] = [];
	for (const [index, cardId] of input.previous.order.entries()) {
		const entry = input.cardsById[cardId];
		if (!entry) continue;
		result.push({
			cardId,
			hash: input.previous.hashes[index] ?? entry.hash,
			index,
		});
	}
	return result;
}

export function matchFile(input: MatchFileInput): MatchFileResult {
	if (!input.fullyValid) {
		return {
			assignments: [],
			newCards: [],
			orphanedIds: [],
			ambiguous: [],
			nextFile: input.previous ?? {
				path: input.file,
				mtime: 0,
				size: 0,
				order: [],
				hashes: [],
			},
		};
	}

	const old = oldItems(input);
	const usedOld = new Set<number>();
	const assignedByNew = new Map<
		number,
		{ cardId: string; confidence: 'exact' | 'inferred' }
	>();

	for (const [newIndex, card] of input.cards.entries()) {
		let best: OldItem | null = null;
		let bestDistance = Number.POSITIVE_INFINITY;
		for (const candidate of old) {
			if (usedOld.has(candidate.index)) continue;
			if (candidate.hash !== card.hash) continue;
			const distance = Math.abs(candidate.index - newIndex);
			if (distance < bestDistance) {
				best = candidate;
				bestDistance = distance;
			}
		}
		if (best) {
			usedOld.add(best.index);
			assignedByNew.set(newIndex, {
				cardId: best.cardId,
				confidence: 'exact',
			});
		}
	}

	const unmatchedNew = input.cards
		.map((card, index) => ({ card, index }))
		.filter(({ index }) => !assignedByNew.has(index));
	const unmatchedOld = old.filter((candidate) => !usedOld.has(candidate.index));

	const ambiguous: Ambiguity[] = [];

	if (unmatchedNew.length === unmatchedOld.length) {
		for (const [offset, item] of unmatchedNew.entries()) {
			const previous = unmatchedOld[offset]!;
			assignedByNew.set(item.index, {
				cardId: previous.cardId,
				confidence: 'inferred',
			});
			usedOld.add(previous.index);
		}
	} else {
		const remainingOld = [...unmatchedOld];
		const remainingNew = [...unmatchedNew];

		while (remainingOld.length > 0 && remainingNew.length > 0) {
			let bestOldIndex = -1;
			let bestNewIndex = -1;
			let bestScore = 0.5;
			for (const [oldOffset, previous] of remainingOld.entries()) {
				for (const [newOffset, next] of remainingNew.entries()) {
					const score = similarity(
						input.cardsById[previous.cardId]?.preview ?? '',
						next.card.preview,
					);
					if (score > bestScore) {
						bestScore = score;
						bestOldIndex = oldOffset;
						bestNewIndex = newOffset;
					}
				}
			}

			if (bestOldIndex === -1 || bestNewIndex === -1) break;
			const previous = remainingOld.splice(bestOldIndex, 1)[0]!;
			const next = remainingNew.splice(bestNewIndex, 1)[0]!;
			assignedByNew.set(next.index, {
				cardId: previous.cardId,
				confidence: 'inferred',
			});
			usedOld.add(previous.index);
		}

		for (const next of remainingNew) {
			if (remainingOld.length > 0) {
				ambiguous.push({
					file: input.file,
					lineStart: next.card.lineStart,
					reason: 'Could not match this card confidently',
				});
			}
		}
	}

	const assignments: Assignment[] = [];
	const newCards: NewAssignment[] = [];
	const order: string[] = [];
	const hashes: string[] = [];

	for (const [index, card] of input.cards.entries()) {
		const assigned = assignedByNew.get(index);
		if (assigned) {
			assignments.push({
				card,
				cardId: assigned.cardId,
				confidence: assigned.confidence,
			});
			order.push(assigned.cardId);
			hashes.push(card.hash);
			continue;
		}
		const cardId = input.generateId();
		newCards.push({ card, cardId });
		order.push(cardId);
		hashes.push(card.hash);
	}

	const orphanedIds = input.fullyValid
		? old
				.filter((candidate) => !usedOld.has(candidate.index))
				.map((candidate) => candidate.cardId)
		: [];

	return {
		assignments,
		newCards,
		orphanedIds,
		ambiguous,
		nextFile: {
			path: input.file,
			mtime: input.previous?.mtime ?? 0,
			size: input.previous?.size ?? 0,
			order,
			hashes,
		},
	};
}

export function matchVault(input: MatchVaultInput): MatchVaultResult {
	const currentPaths = new Set(
		input.currentPaths ?? input.files.map((file) => file.file),
	);
	const results: Record<string, MatchFileResult> = {};
	const transfers: Transfer[] = [];
	const ambiguous: Ambiguity[] = [];

	for (const file of input.files) {
		const result = matchFile({
			file: file.file,
			cards: file.cards,
			previous: input.state.files[file.file],
			cardsById: input.state.cards,
			fullyValid: file.fullyValid,
			generateId: () => input.generateId(),
		});
		results[file.file] = result;
		ambiguous.push(...result.ambiguous);
	}

	const missingFiles = Object.keys(input.state.files).filter(
		(path) => !currentPaths.has(path),
	);

	const missingCandidates: Array<{ cardId: string; fromFile: string }> = [];
	for (const path of missingFiles) {
		const previous = input.state.files[path];
		for (const cardId of previous?.order ?? []) {
			if (input.state.cards[cardId]) {
				missingCandidates.push({ cardId, fromFile: path });
			}
		}
	}

	for (const [file, result] of Object.entries(results)) {
		for (const cardId of result.orphanedIds) {
			missingCandidates.push({ cardId, fromFile: file });
		}
	}

	for (const candidate of missingCandidates) {
		if (transfers.some((transfer) => transfer.cardId === candidate.cardId)) {
			continue;
		}
		const entry = input.state.cards[candidate.cardId];
		if (!entry) continue;

		let claimed = false;
		for (const [file, result] of Object.entries(results)) {
			if (file === candidate.fromFile) continue;
			const matchIndex = result.newCards.findIndex(
				(next) => next.card.hash === entry.hash,
			);
			if (matchIndex === -1) continue;
			const [next] = result.newCards.splice(matchIndex, 1);
			if (!next) continue;
			result.assignments.push({
				card: next.card,
				cardId: candidate.cardId,
				confidence: 'exact',
			});
			const index = result.nextFile.order.indexOf(next.cardId);
			if (index !== -1) result.nextFile.order[index] = candidate.cardId;
			const orphanIndex = result.orphanedIds.indexOf(candidate.cardId);
			if (orphanIndex !== -1) result.orphanedIds.splice(orphanIndex, 1);
			transfers.push({
				cardId: candidate.cardId,
				fromFile: candidate.fromFile,
				toFile: file,
			});
			claimed = true;
			break;
		}
		if (!claimed) continue;
	}

	const transferred = new Set(transfers.map((transfer) => transfer.cardId));
	const orphanedIds: string[] = [];
	for (const candidate of missingCandidates) {
		if (!transferred.has(candidate.cardId)) {
			orphanedIds.push(candidate.cardId);
		}
	}
	for (const result of Object.values(results)) {
		for (const cardId of result.orphanedIds) {
			if (!transferred.has(cardId) && !orphanedIds.includes(cardId)) {
				orphanedIds.push(cardId);
			}
		}
	}

	return { files: results, transfers, orphanedIds, ambiguous };
}
