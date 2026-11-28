import type { CardEntry, FileEntry, ParsedCard, PersistedState } from '../types';

export interface Assignment {
	card: ParsedCard;
	cardId: string;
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

function similarity(left: Set<string>, right: Set<string>): number {
	if (left.size === 0 || right.size === 0) return 0;
	let intersection = 0;
	for (const token of left) {
		if (right.has(token)) intersection += 1;
	}
	return (2 * intersection) / (left.size + right.size);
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

function emptyFile(file: string, previous?: FileEntry): FileEntry {
	return (
		previous ?? {
			path: file,
			mtime: 0,
			size: 0,
			order: [],
			hashes: [],
		}
	);
}

export function matchFile(input: MatchFileInput): MatchFileResult {
	if (!input.fullyValid) {
		return {
			assignments: [],
			newCards: [],
			orphanedIds: [],
			ambiguous: [],
			nextFile: emptyFile(input.file, input.previous),
		};
	}

	const old = oldItems(input);
	const usedOld = new Set<number>();
	const assignedByNew = new Map<number, string>();
	const ambiguous: Ambiguity[] = [];

	const sourceIndices = new Map<string, number[]>();
	for (const [index, card] of input.cards.entries()) {
		if (!card.sourceId) continue;
		const indices = sourceIndices.get(card.sourceId) ?? [];
		indices.push(index);
		sourceIndices.set(card.sourceId, indices);
	}
	const duplicateIndices = new Set<number>();
	for (const [id, indices] of sourceIndices) {
		if (indices.length < 2) continue;
		for (const index of indices) {
			duplicateIndices.add(index);
			ambiguous.push({
				file: input.file,
				lineStart: input.cards[index]?.lineStart ?? 0,
				reason: `Duplicate anki-card ID "${id}"`,
			});
		}
	}

	for (const [index, card] of input.cards.entries()) {
		if (!card.sourceId || duplicateIndices.has(index)) continue;
		const entry = input.cardsById[card.sourceId];
		if (!entry) continue;
		assignedByNew.set(index, card.sourceId);
		const previous = old.find((candidate) => candidate.cardId === card.sourceId);
		if (previous) usedOld.add(previous.index);
	}

	for (const [newIndex, card] of input.cards.entries()) {
		if (card.sourceId !== null || duplicateIndices.has(newIndex)) continue;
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
			assignedByNew.set(newIndex, best.cardId);
		}
	}

	const unmatchedNew = input.cards
		.map((card, index) => ({ card, index }))
		.filter(
			({ card, index }) =>
				card.sourceId === null &&
				!duplicateIndices.has(index) &&
				!assignedByNew.has(index),
		);
	const unmatchedOld = old.filter((candidate) => !usedOld.has(candidate.index));

	if (unmatchedNew.length === unmatchedOld.length) {
		const remainingOld = [...unmatchedOld];
		for (const item of unmatchedNew) {
			const offset = remainingOld.findIndex(
				(previous) => input.cardsById[previous.cardId]?.model === item.card.model,
			);
			if (offset === -1) continue;
			const previous = remainingOld.splice(offset, 1)[0]!;
			assignedByNew.set(item.index, previous.cardId);
			usedOld.add(previous.index);
		}
	} else {
		const remainingOld = [...unmatchedOld];
		const remainingNew = [...unmatchedNew];
		const oldTokens = new Map<string, Set<string>>();
		const newTokens = new Map<number, Set<string>>();
		for (const { card, index } of remainingNew) {
			newTokens.set(index, tokens(card.preview));
		}
		const previewTokens = (cardId: string): Set<string> => {
			let result = oldTokens.get(cardId);
			if (!result) {
				result = tokens(input.cardsById[cardId]?.preview ?? '');
				oldTokens.set(cardId, result);
			}
			return result;
		};

		while (remainingOld.length > 0 && remainingNew.length > 0) {
			let bestOldIndex = -1;
			let bestNewIndex = -1;
			let bestScore = 0.5;
			for (const [oldOffset, previous] of remainingOld.entries()) {
				for (const [newOffset, next] of remainingNew.entries()) {
					if (
						input.cardsById[previous.cardId]?.model !== next.card.model
					) {
						continue;
					}
					const score = similarity(
						previewTokens(previous.cardId),
						newTokens.get(next.index)!,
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
			assignedByNew.set(next.index, previous.cardId);
			usedOld.add(previous.index);
		}

		if (remainingOld.length > 0) {
			for (const next of remainingNew) {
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
		if (duplicateIndices.has(index)) continue;
		const cardId = assignedByNew.get(index);
		if (cardId) {
			assignments.push({ card, cardId });
			order.push(cardId);
			hashes.push(card.hash);
			continue;
		}
		const sourceId = card.sourceId;
		const generated = sourceId ?? input.generateId();
		newCards.push({ card, cardId: generated });
		order.push(generated);
		hashes.push(card.hash);
	}

	const orphanedIds = old
		.filter((candidate) => !usedOld.has(candidate.index))
		.map((candidate) => candidate.cardId);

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

export function findMovedCardId(
	card: ParsedCard,
	state: PersistedState,
	currentPaths: ReadonlySet<string>,
): string | null {
	const candidates = new Set<string>();
	for (const [path, file] of Object.entries(state.files)) {
		if (currentPaths.has(path)) continue;
		for (const cardId of file.order) {
			const entry = state.cards[cardId];
			if (!entry || entry.noteId === null) continue;
			if (entry.model !== card.model) continue;
			if (entry.hash !== card.hash) continue;
			candidates.add(cardId);
		}
	}
	if (candidates.size > 1) {
		throw new Error('Multiple moved cards match this block');
	}
	return [...candidates][0] ?? null;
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

	const owners = new Map<
		string,
		Array<{ file: string; lineStart: number }>
	>();
	const addOwner = (cardId: string, file: string, lineStart: number): void => {
		const list = owners.get(cardId) ?? [];
		if (!list.some((owner) => owner.file === file)) {
			list.push({ file, lineStart });
		}
		owners.set(cardId, list);
	};

	const parsedFiles = new Set(Object.keys(results));
	for (const [file, result] of Object.entries(results)) {
		const lines = new Map<string, number>();
		for (const assignment of result.assignments) {
			lines.set(assignment.cardId, assignment.card.lineStart);
		}
		for (const next of result.newCards) {
			if (!lines.has(next.cardId)) lines.set(next.cardId, next.card.lineStart);
		}
		for (const cardId of result.nextFile.order) {
			addOwner(cardId, file, lines.get(cardId) ?? 1);
		}
	}
	for (const path of currentPaths) {
		if (parsedFiles.has(path)) continue;
		const previous = input.state.files[path];
		for (const cardId of previous?.order ?? []) {
			addOwner(cardId, path, 1);
		}
	}

	const conflictIds = new Set<string>();
	for (const [cardId, occurrences] of owners) {
		if (occurrences.length < 2) continue;
		conflictIds.add(cardId);
		for (const occurrence of occurrences) {
			ambiguous.push({
				file: occurrence.file,
				lineStart: occurrence.lineStart,
				reason: `Card ID "${cardId}" appears in multiple live files`,
			});
		}
	}
	if (conflictIds.size > 0) {
		for (const result of Object.values(results)) {
			result.assignments = result.assignments.filter(
				(assignment) => !conflictIds.has(assignment.cardId),
			);
			result.newCards = result.newCards.filter(
				(next) => !conflictIds.has(next.cardId),
			);
		}
	}

	const assignedByFile = new Map<string, string>();
	for (const [file, result] of Object.entries(results)) {
		for (const assignment of result.assignments) {
			assignedByFile.set(assignment.cardId, file);
		}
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

	const transferred = new Set<string>();
	for (const candidate of missingCandidates) {
		if (transferred.has(candidate.cardId)) continue;
		const target = assignedByFile.get(candidate.cardId);
		if (target && target !== candidate.fromFile) {
			transferred.add(candidate.cardId);
			transfers.push({
				cardId: candidate.cardId,
				fromFile: candidate.fromFile,
				toFile: target,
			});
			continue;
		}
		const entry = input.state.cards[candidate.cardId];
		if (!entry) continue;

		for (const [file, result] of Object.entries(results)) {
			if (file === candidate.fromFile) continue;
			const matchIndex = result.newCards.findIndex(
				(next) => next.card.hash === entry.hash,
			);
			if (matchIndex === -1) continue;
			const [next] = result.newCards.splice(matchIndex, 1);
			if (!next) continue;
			result.assignments.push({ card: next.card, cardId: candidate.cardId });
			const index = result.nextFile.order.indexOf(next.cardId);
			if (index !== -1) result.nextFile.order[index] = candidate.cardId;
			const orphanIndex = result.orphanedIds.indexOf(candidate.cardId);
			if (orphanIndex !== -1) result.orphanedIds.splice(orphanIndex, 1);
			transfers.push({
				cardId: candidate.cardId,
				fromFile: candidate.fromFile,
				toFile: file,
			});
			transferred.add(candidate.cardId);
			break;
		}
	}

	const orphanedIds: string[] = [];
	const seen = new Set<string>();
	for (const candidate of missingCandidates) {
		if (
			!transferred.has(candidate.cardId) &&
			!seen.has(candidate.cardId)
		) {
			seen.add(candidate.cardId);
			orphanedIds.push(candidate.cardId);
		}
	}

	return { files: results, transfers, orphanedIds, ambiguous };
}
