import type { ParsedCard } from '../types';
import type { Assignment, NewAssignment } from './matcher';
import { formatCardIdComment, isCardId, parseCardIdLine } from '../parser/card-id';

export interface CardIdInsertion {
	/** 1-based line number of the closing fence. */
	afterLine: number;
	id: string;
}

const CLOSING_FENCE = /^\s{0,3}(`{3,}|~{3,})\s*$/;

function hasCardIdComment(lines: string[], afterLine: number): boolean {
	let index = afterLine;
	let blanks = 0;
	while (index < lines.length && blanks <= 2) {
		const line = lines[index] ?? '';
		if (line.trim().length === 0) {
			blanks += 1;
			index += 1;
			continue;
		}
		return parseCardIdLine(line) !== null;
	}
	return false;
}

export function insertCardIdComments(
	text: string,
	insertions: CardIdInsertion[],
): string {
	if (insertions.length === 0) return text;
	const lines = text.split('\n');
	const seen = new Set<string>();
	const ordered = [...insertions].sort((a, b) => b.afterLine - a.afterLine);
	for (const insertion of ordered) {
		if (!Number.isInteger(insertion.afterLine) || insertion.afterLine < 1) {
			throw new Error(`Invalid insertion line ${insertion.afterLine}`);
		}
		if (insertion.afterLine > lines.length) {
			throw new Error(`Insertion line ${insertion.afterLine} is past the file`);
		}
		if (!CLOSING_FENCE.test(lines[insertion.afterLine - 1] ?? '')) {
			throw new Error(
				`Insertion line ${insertion.afterLine} is not a closing fence`,
			);
		}
		if (seen.has(insertion.id)) continue;
		seen.add(insertion.id);
		if (hasCardIdComment(lines, insertion.afterLine)) continue;
		const closing = lines[insertion.afterLine - 1] ?? '';
		const indent = /^[\t ]*/.exec(closing)?.[0] ?? '';
		lines.splice(
			insertion.afterLine,
			0,
			`${indent}${formatCardIdComment(insertion.id)}`,
		);
	}
	return lines.join('\n');
}


export function planMissingCardIds(
	cards: ParsedCard[],
	assignments: Assignment[],
	newCards: NewAssignment[],
	overrides: ReadonlyMap<ParsedCard, string> = new Map(),
): CardIdInsertion[] {
	const assigned = new Map<ParsedCard, string>();
	for (const assignment of assignments) {
		assigned.set(assignment.card, assignment.cardId);
	}
	for (const next of newCards) assigned.set(next.card, next.cardId);

	const insertions: CardIdInsertion[] = [];
	const seen = new Set<string>();
	for (const card of cards) {
		if (card.sourceId !== null) continue;
		const id = (overrides.get(card) ?? assigned.get(card))?.trim();
		if (!id) continue;
		if (!isCardId(id)) {
			throw new Error(`Invalid anki-card ID "${id}"`);
		}
		if (seen.has(id)) {
			throw new Error(`Duplicate anki-card ID "${id}"`);
		}
		seen.add(id);
		insertions.push({ afterLine: card.lineEnd, id });
	}
	return insertions;
}
