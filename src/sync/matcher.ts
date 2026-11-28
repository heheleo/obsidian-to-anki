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

export interface MatchFileInput {
	file: string;
	cards: ParsedCard[];
	previous?: FileEntry;
	cardsById: Record<string, CardEntry>;
	fullyValid: boolean;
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
	/** All Markdown paths currently in the vault, including untouched files. */
	currentPaths?: string[];
}

export interface MatchVaultResult {
	files: Record<string, MatchFileResult>;
	orphanedIds: string[];
	ambiguous: Ambiguity[];
}

export function matchFile(input: MatchFileInput): MatchFileResult {
	if (!input.fullyValid) {
		return {
			assignments: [],
			newCards: [],
			orphanedIds: [],
			ambiguous: [],
			nextFile: input.previous ?? { path: input.file, mtime: 0, size: 0 },
		};
	}

	const counts = new Map<string, number>();
	for (const card of input.cards) {
		if (!card.sourceId) continue;
		counts.set(card.sourceId, (counts.get(card.sourceId) ?? 0) + 1);
	}

	const assignments: Assignment[] = [];
	const newCards: NewAssignment[] = [];
	const ambiguous: Ambiguity[] = [];
	const assignedIds = new Set<string>();

	for (const card of input.cards) {
		if (!card.sourceId) {
			ambiguous.push({
				file: input.file,
				lineStart: card.lineStart,
				reason: 'Card is missing an anki-card UUID',
			});
			continue;
		}
		if ((counts.get(card.sourceId) ?? 0) > 1) {
			ambiguous.push({
				file: input.file,
				lineStart: card.lineStart,
				reason: `Duplicate anki-card ID "${card.sourceId}"`,
			});
			continue;
		}
		assignedIds.add(card.sourceId);
		if (input.cardsById[card.sourceId]) {
			assignments.push({ card, cardId: card.sourceId });
		} else {
			newCards.push({ card, cardId: card.sourceId });
		}
	}

	const orphanedIds: string[] = [];
	for (const entry of Object.values(input.cardsById)) {
		if (entry.file === input.file && !assignedIds.has(entry.id)) {
			orphanedIds.push(entry.id);
		}
	}

	return {
		assignments,
		newCards,
		orphanedIds,
		ambiguous,
		nextFile: {
			path: input.file,
			mtime: input.previous?.mtime ?? 0,
			size: input.previous?.size ?? 0,
		},
	};
}

export function matchVault(input: MatchVaultInput): MatchVaultResult {
	const currentPaths = new Set(
		input.currentPaths ?? input.files.map((file) => file.file),
	);
	const results: Record<string, MatchFileResult> = {};
	const ambiguous: Ambiguity[] = [];

	for (const file of input.files) {
		const result = matchFile({
			file: file.file,
			cards: file.cards,
			previous: input.state.files[file.file],
			cardsById: input.state.cards,
			fullyValid: file.fullyValid,
		});
		results[file.file] = result;
		ambiguous.push(...result.ambiguous);
	}

	const parsedFiles = new Set(Object.keys(results));
	const owners = new Map<
		string,
		Array<{ file: string; lineStart: number }>
	>();
	const addOwner = (cardId: string, file: string, lineStart: number): void => {
		const list = owners.get(cardId) ?? [];
		list.push({ file, lineStart });
		owners.set(cardId, list);
	};

	for (const [file, result] of Object.entries(results)) {
		for (const assignment of result.assignments) {
			addOwner(assignment.cardId, file, assignment.card.lineStart);
		}
		for (const next of result.newCards) {
			addOwner(next.cardId, file, next.card.lineStart);
		}
	}
	for (const entry of Object.values(input.state.cards)) {
		if (entry.status === 'orphaned') continue;
		if (parsedFiles.has(entry.file)) continue;
		if (!currentPaths.has(entry.file)) continue;
		addOwner(entry.id, entry.file, 1);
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
			const assignments: Assignment[] = [];
			for (const assignment of result.assignments) {
				if (!conflictIds.has(assignment.cardId)) assignments.push(assignment);
			}
			result.assignments = assignments;
			const newCards: NewAssignment[] = [];
			for (const next of result.newCards) {
				if (!conflictIds.has(next.cardId)) newCards.push(next);
			}
			result.newCards = newCards;
		}
	}

	const assignedIds = new Set<string>();
	for (const result of Object.values(results)) {
		for (const assignment of result.assignments) {
			assignedIds.add(assignment.cardId);
		}
	}

	const orphanCandidates = new Set<string>();
	for (const result of Object.values(results)) {
		for (const cardId of result.orphanedIds) {
			if (!conflictIds.has(cardId)) orphanCandidates.add(cardId);
		}
	}
	for (const entry of Object.values(input.state.cards)) {
		if (!currentPaths.has(entry.file) && !conflictIds.has(entry.id)) {
			orphanCandidates.add(entry.id);
		}
	}
	for (const cardId of assignedIds) orphanCandidates.delete(cardId);

	return {
		files: results,
		orphanedIds: [...orphanCandidates],
		ambiguous,
	};
}
