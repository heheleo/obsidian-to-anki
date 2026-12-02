import { compileCloze } from '../../parser/cloze';
import type { NoteTypeKind } from '../../types';

export interface EditorValidationInput {
	kind: NoteTypeKind;
	clozeField: string | null;
	fieldNames: string[];
	values: Record<string, string>;
}

/** Compares every key in both records, treating a missing key as a change. */
export function isDirty(
	initial: Record<string, string>,
	current: Record<string, string>,
): boolean {
	const names = new Set([...Object.keys(initial), ...Object.keys(current)]);
	for (const name of names) {
		if (initial[name] !== current[name]) return true;
	}
	return false;
}

/**
 * Returns the first blocking editor message, or `null` when the values can be
 * saved. Only cloze cards have editor-level validation; other note types rely
 * on the sync validation.
 */
export function validateEditorValues(
	input: EditorValidationInput,
): string | null {
	if (input.kind !== 'cloze') return null;
	const field = input.clozeField ?? input.fieldNames[0] ?? '';
	const compiled = compileCloze(input.values[field] ?? '');
	const issue = compiled.issues[0];
	if (issue !== undefined) return issue;
	if (compiled.groups.length === 0) {
		return `Cloze field "${field}" has no cloze markers`;
	}
	return null;
}
