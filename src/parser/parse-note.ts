import type { CardDraft, ParsedCard } from '../types';
import { compileCloze } from './cloze';
import { parseCardIdLine } from './card-id';
import { hashCard } from '../sync/hash';
import { messageOf } from '../utils/errors';
import { isRecord } from '../utils/guards';
import {
	normalizeTags,
	resolveClozeField,
	scalarToString,
	type CardDefaults,
	type NoteTypeInfo,
} from './validate';

export interface ParseContext {
	sourcePath: string;
	defaults: CardDefaults;
	noteTypes: Map<string, NoteTypeInfo>;
	parseYaml(text: string): unknown;
}

export interface ParseIssue {
	file: string;
	line: number;
	message: string;
}

export interface ParsedFile {
	cards: ParsedCard[];
	issues: ParseIssue[];
	fullyValid: boolean;
}

const RESERVED = new Set(['deck', 'model', 'tags']);

function cloneDefaults(defaults: CardDefaults): CardDefaults {
	return { ...defaults, tags: [...defaults.tags] };
}

function frontmatterDefaults(
	text: string,
	ctx: ParseContext,
	issues: ParseIssue[],
): CardDefaults {
	const lines = text.split('\n');
	if (lines[0]?.trim() !== '---') return cloneDefaults(ctx.defaults);

	let end = -1;
	for (let i = 1; i < lines.length; i += 1) {
		if (lines[i]?.trim() === '---') {
			end = i;
			break;
		}
	}
	if (end === -1) return cloneDefaults(ctx.defaults);

	const yaml = lines.slice(1, end).join('\n');
	let parsed: unknown;
	try {
		parsed = ctx.parseYaml(yaml);
	} catch (error) {
		issues.push({
			file: ctx.sourcePath,
			line: 1,
			message: `Invalid frontmatter: ${messageOf(error)}`,
		});
		return cloneDefaults(ctx.defaults);
	}

	const defaults = cloneDefaults(ctx.defaults);
	if (!isRecord(parsed) || !isRecord(parsed.anki)) return defaults;

	const anki = parsed.anki;
	if (typeof anki.deck === 'string' && anki.deck.trim().length > 0) {
		defaults.deck = anki.deck;
	}
	if (typeof anki.model === 'string' && anki.model.trim().length > 0) {
		defaults.model = anki.model;
	}
	if (anki.tags !== undefined) {
		try {
			defaults.tags = normalizeTags(anki.tags);
		} catch (error) {
			issues.push({
				file: ctx.sourcePath,
				line: 1,
				message: messageOf(error),
			});
		}
	}
	return defaults;
}

interface Fence {
	lineStart: number;
	lineEnd: number;
	body: string;
}

function findFences(text: string, file: string, issues: ParseIssue[]): Fence[] {
	const lines = text.split('\n');
	const fences: Fence[] = [];

	for (let i = 0; i < lines.length; i += 1) {
		const open = /^\s{0,3}(`{3,}|~{3,})\s*([^\s`]*)\s*$/.exec(
			lines[i] ?? '',
		);
		if (!open || open[2] !== 'anki') continue;

		const fence = open[1]!;
		const character = fence[0]!;
		const closing = new RegExp(
			`^\\s{0,3}${character}{${fence.length},}\\s*$`,
		);
		let close = -1;
		for (let j = i + 1; j < lines.length; j += 1) {
			if (closing.test(lines[j] ?? '')) {
				close = j;
				break;
			}
		}

		if (close === -1) {
			issues.push({
				file,
				line: i + 1,
				message: 'Unclosed anki code block',
			});
			break;
		}

		fences.push({
			lineStart: i + 1,
			lineEnd: close + 1,
			body: lines.slice(i + 1, close).join('\n'),
		});
		i = close;
	}

	return fences;
}

function blockValues(
	block: unknown,
	ctx: ParseContext,
	defaults: CardDefaults,
	line: number,
	issues: ParseIssue[],
): {
	model: NoteTypeInfo;
	deck: string;
	tags: string[];
	rawFields: Record<string, string>;
} | null {
	if (!isRecord(block)) {
		issues.push({ file: ctx.sourcePath, line, message: 'Block must be a YAML mapping' });
		return null;
	}

	const modelName =
		typeof block.model === 'string' && block.model.trim().length > 0
			? block.model
			: defaults.model;
	const model = ctx.noteTypes.get(modelName);
	if (!model) {
		issues.push({
			file: ctx.sourcePath,
			line,
			message: `Unknown note type "${modelName}"`,
		});
		return null;
	}

	const deck =
		typeof block.deck === 'string' && block.deck.trim().length > 0
			? block.deck
			: defaults.deck;

	let tags = [...defaults.tags];
	if (block.tags !== undefined) {
		try {
			tags = [...new Set([...defaults.tags, ...normalizeTags(block.tags)])];
		} catch (error) {
			issues.push({
				file: ctx.sourcePath,
				line,
				message: messageOf(error),
			});
			return null;
		}
	}

	const rawFields: Record<string, string> = {};
	for (const [key, value] of Object.entries(block)) {
		if (RESERVED.has(key)) continue;
		if (!model.fields.includes(key)) {
			issues.push({
				file: ctx.sourcePath,
				line,
				message: `Unknown field "${key}" for note type "${model.name}"`,
			});
			return null;
		}
		const stringValue = scalarToString(value);
		if (stringValue === null) {
			issues.push({
				file: ctx.sourcePath,
				line,
				message: `Field "${key}" must be a scalar`,
			});
			return null;
		}
		rawFields[key] = stringValue;
	}

	return { model, deck, tags, rawFields };
}

function previewOf(fields: Record<string, string>, fieldNames: string[]): string {
	const first = fields[fieldNames[0] ?? ''] ?? '';
	return first.replace(/\s+/g, ' ').trim().slice(0, 160);
}

interface CardIdLookup {
	id: string | null;
	line: number | null;
	error: string | null;
}

function cardIdAfterFence(lines: string[], fence: Fence): CardIdLookup {
	let index = fence.lineEnd;
	let blanks = 0;
	while (index < lines.length && blanks <= 2) {
		const line = lines[index] ?? '';
		if (line.trim().length === 0) {
			blanks += 1;
			index += 1;
			continue;
		}
		const parsed = parseCardIdLine(line);
		if (parsed === null) return { id: null, line: null, error: null };
		if ('error' in parsed) {
			return { id: null, line: index + 1, error: parsed.error };
		}
		return { id: parsed.id, line: index + 1, error: null };
	}
	return { id: null, line: null, error: null };
}

export async function parseNoteFile(
	text: string,
	ctx: ParseContext,
): Promise<ParsedFile> {
	const issues: ParseIssue[] = [];
	const defaults = frontmatterDefaults(text, ctx, issues);
	const cards: ParsedCard[] = [];
	const lines = text.split('\n');
	const seenIds = new Set<string>();

	for (const fence of findFences(text, ctx.sourcePath, issues)) {
		const cardId = cardIdAfterFence(lines, fence);
		if (cardId.error !== null) {
			issues.push({
				file: ctx.sourcePath,
				line: cardId.line ?? fence.lineStart,
				message: cardId.error,
			});
		}
		if (cardId.id !== null) {
			if (seenIds.has(cardId.id)) {
				issues.push({
					file: ctx.sourcePath,
					line: cardId.line ?? fence.lineStart,
					message: `Duplicate anki-card ID "${cardId.id}"`,
				});
			} else {
				seenIds.add(cardId.id);
			}
		}
		let block: unknown;
		try {
			block = ctx.parseYaml(fence.body);
		} catch (error) {
			issues.push({
				file: ctx.sourcePath,
				line: fence.lineStart,
				message: `Invalid YAML: ${messageOf(error)}`,
			});
			continue;
		}

		const values = blockValues(
			block,
			ctx,
			defaults,
			fence.lineStart,
			issues,
		);
		if (!values) continue;

		const fields: Record<string, string> = {};
		for (const field of values.model.fields) {
			fields[field] = values.rawFields[field] ?? '';
		}
		const sourceFields = { ...fields };

		const clozeField =
			values.model.kind === 'cloze'
				? resolveClozeField(values.model)
				: null;
		if (values.model.kind === 'cloze' && clozeField !== null) {
			if (!values.model.fields.includes(clozeField)) {
				issues.push({
					file: ctx.sourcePath,
					line: fence.lineStart,
					message: 'Cloze note type has no cloze field',
				});
				continue;
			}
			const compiled = compileCloze(fields[clozeField] ?? '');
			if (compiled.issues.length > 0) {
				for (const message of compiled.issues) {
					issues.push({
						file: ctx.sourcePath,
						line: fence.lineStart,
						message,
					});
				}
				continue;
			}
			if (compiled.groups.length === 0) {
				issues.push({
					file: ctx.sourcePath,
					line: fence.lineStart,
					message: `Cloze field "${clozeField}" has no cloze markers`,
				});
				continue;
			}
			fields[clozeField] = compiled.text;
		}

		const draft: CardDraft = {
			file: ctx.sourcePath,
			lineStart: fence.lineStart,
			lineEnd: fence.lineEnd,
			sourceId: cardId.id,
			model: values.model.name,
			deck: values.deck,
			tags: values.tags,
			kind: values.model.kind,
			clozeField,
			fieldNames: [...values.model.fields],
			fields,
			sourceFields,
			sourceBody: fence.body,
			preview: previewOf(fields, values.model.fields),
		};
		const hashes = await hashCard(draft);
		cards.push({ ...draft, ...hashes });
	}

	return {
		cards,
		issues,
		fullyValid: issues.length === 0,
	};
}
