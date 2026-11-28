import { parse as parseYaml, stringify } from 'yaml';
import { isRecord } from '../utils/guards';

export function updateBlockFields(
	body: string,
	values: Record<string, string>,
): string {
	const parsed: unknown = parseYaml(body);
	if (!isRecord(parsed)) {
		throw new Error('Card block must be a YAML mapping');
	}
	for (const [name, value] of Object.entries(values)) {
		parsed[name] = value;
	}
	return stringify(parsed, { lineWidth: 0 }).replace(/\n$/, '');
}

const OPEN_FENCE = /^\s{0,3}(`{3,}|~{3,})\s*anki\s*$/;
const CLOSE_FENCE = /^\s{0,3}(`{3,}|~{3,})\s*$/;

export function replaceBlockBody(
	text: string,
	lineStart: number,
	lineEnd: number,
	body: string,
	expectedBody?: string,
): string {
	const lines = text.split('\n');
	if (
		lineStart < 1 ||
		lineEnd > lines.length ||
		lineEnd <= lineStart
	) {
		throw new Error('Invalid anki block range');
	}
	if (!CLOSE_FENCE.test(lines[lineEnd - 1] ?? '')) {
		throw new Error('Block does not end with a closing fence');
	}
	if (!OPEN_FENCE.test(lines[lineStart - 1] ?? '')) {
		throw new Error('Block does not start with an anki opening fence');
	}
	if (
		expectedBody !== undefined &&
		lines.slice(lineStart, lineEnd - 1).join('\n') !== expectedBody
	) {
		throw new Error('Card changed since the editor opened; reopen it');
	}
	const normalized = body.replace(/\n$/, '');
	const bodyLines = normalized.length === 0 ? [] : normalized.split('\n');
	return [
		...lines.slice(0, lineStart),
		...bodyLines,
		...lines.slice(lineEnd - 1),
	].join('\n');
}
