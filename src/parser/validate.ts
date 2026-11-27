import type { NoteTypeKind } from '../types';

export interface NoteTypeInfo {
	name: string;
	kind: NoteTypeKind;
	fields: string[];
	clozeField: string | null;
}

export interface CardDefaults {
	deck: string;
	model: string;
	tags: string[];
}

export function normalizeTags(value: unknown): string[] {
	if (value === undefined || value === null) return [];
	const raw = Array.isArray(value)
		? value
		: typeof value === 'string'
			? value.split(',')
			: null;
	if (!raw) throw new Error('tags must be a list or a comma-separated string');

	const tags: string[] = [];
	for (const item of raw) {
		if (typeof item !== 'string') throw new Error('tag must be a string');
		const tag = item.trim().replace(/^#+/, '');
		if (tag.length === 0) continue;
		if (/\s/.test(tag)) throw new Error(`tag "${tag}" contains whitespace`);
		if (!tags.includes(tag)) tags.push(tag);
	}
	return tags;
}

export function scalarToString(value: unknown): string | null {
	if (typeof value === 'string') return value;
	if (typeof value === 'number' || typeof value === 'boolean') {
		return String(value);
	}
	if (value === null) return '';
	return null;
}

export function resolveClozeField(noteType: NoteTypeInfo): string {
	if (noteType.clozeField && noteType.fields.includes(noteType.clozeField)) {
		return noteType.clozeField;
	}
	return noteType.fields[0] ?? '';
}
