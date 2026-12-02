export interface ClozeCompilation {
	text: string;
	groups: number[];
	issues: string[];
}

interface Marker {
	answer: string;
	hint: string | null;
	explicit: number | null;
}

type Part =
	| { type: 'text'; text: string }
	| { type: 'marker'; marker: Marker }
	| { type: 'native'; text: string; groups: number[] };

const ESCAPABLE = new Set(['{', '}', '|', '\\']);

const MATH_DELIMITERS: Array<{ open: string; close: string }> = [
	{ open: '$$', close: '$$' },
	{ open: '\\(', close: '\\)' },
	{ open: '\\[', close: '\\]' },
];

function mathOpenAt(
	source: string,
	index: number,
): { close: string; length: number } | null {
	for (const delimiter of MATH_DELIMITERS) {
		if (source.startsWith(delimiter.open, index)) {
			return { close: delimiter.close, length: delimiter.open.length };
		}
	}
	if (source[index] === '$' && source[index + 1] !== '$') {
		return { close: '$', length: 1 };
	}
	return null;
}

function mathCloseLength(
	source: string,
	index: number,
	close: string,
): number {
	if (close === '$') return source[index] === '$' ? 1 : -1;
	if (close === '$$') return source.startsWith('$$', index) ? 2 : -1;
	return source.startsWith(close, index) ? close.length : -1;
}

function hasClosingDelimiter(
	source: string,
	index: number,
	close: string,
): boolean {
	return source.indexOf(close, index + close.length) !== -1;
}

function findSimpleMarkerEnd(
	source: string,
	start: number,
): { end: number; nested: boolean } {
	let depth = 1;
	let nested = false;
	for (let j = start + 1; j < source.length; j += 1) {
		const char = source[j];
		if (char === '\\') {
			j += 1;
			continue;
		}
		if (char === '{') {
			depth += 1;
			nested = true;
			continue;
		}
		if (char === '}') {
			depth -= 1;
			if (depth === 0) return { end: j, nested };
		}
	}
	return { end: -1, nested };
}

function unescape(value: string): string {
	let result = '';
	for (let i = 0; i < value.length; i += 1) {
		const char = value[i];
		if (char === '\\' && i + 1 < value.length) {
			const next = value[i + 1]!;
			if (ESCAPABLE.has(next)) {
				result += next;
				i += 1;
				continue;
			}
		}
		result += char;
	}
	return result;
}

function splitHint(content: string): { answer: string; hint: string | null } {
	let close: string | null = null;
	for (let i = 0; i < content.length; i += 1) {
		const char = content[i];
		if (close !== null) {
			if (close === '$') {
				if (char === '\\') {
					i += 1;
					continue;
				}
				if (char === '$') close = null;
				continue;
			}
			const length = mathCloseLength(content, i, close);
			if (length > 0) {
				close = null;
				i += length - 1;
			}
			continue;
		}
		if (char === '\\') {
			const next = content[i + 1];
			if (next === '(') {
				close = '\\)';
				i += 1;
				continue;
			}
			if (next === '[') {
				close = '\\]';
				i += 1;
				continue;
			}
			i += 1;
			continue;
		}
		const math = mathOpenAt(content, i);
		if (math && hasClosingDelimiter(content, i, math.close)) {
			close = math.close;
			i += math.length - 1;
			continue;
		}
		if (char === '|') {
			return {
				answer: unescape(content.slice(0, i)),
				hint: unescape(content.slice(i + 1)),
			};
		}
	}
	return { answer: unescape(content), hint: null };
}

function parseExplicit(content: string): {
	answer: string;
	explicit: number | null;
} {
	const match = /^(\d+):([\s\S]*)$/.exec(content);
	if (!match) return { answer: content, explicit: null };
	return { answer: match[2]!, explicit: Number(match[1]) };
}

function findFenceEnd(source: string, start: number, fence: string): number {
	const next = source.indexOf(fence, start + fence.length);
	return next === -1 ? source.length : next + fence.length;
}

function findInlineCodeEnd(source: string, start: number): number {
	let run = 1;
	while (source[start + run] === '`') run += 1;
	const fence = '`'.repeat(run);
	const next = source.indexOf(fence, start + run);
	return next === -1 ? -1 : next + run;
}

function parseNativeGroups(marker: string): number[] {
	const match = /^\{\{c([\d,]+)::/.exec(marker);
	if (!match) return [];
	return match[1]!
		.split(',')
		.map((part) => Number(part))
		.filter((value) => Number.isInteger(value) && value > 0);
}

function scan(source: string): { parts: Part[]; issues: string[] } {
	const parts: Part[] = [];
	const issues: string[] = [];
	let text = '';
	const flush = () => {
		if (text.length > 0) {
			parts.push({ type: 'text', text });
			text = '';
		}
	};

	let i = 0;
	while (i < source.length) {
		if (source.startsWith('```', i) || source.startsWith('~~~', i)) {
			const fence = source.slice(i, i + 3);
			const end = findFenceEnd(source, i, fence);
			text += source.slice(i, end);
			i = end;
			continue;
		}

		if (source[i] === '`') {
			const end = findInlineCodeEnd(source, i);
			if (end === -1) {
				text += source[i];
				i += 1;
				continue;
			}
			text += source.slice(i, end);
			i = end;
			continue;
		}

		const math = MATH_DELIMITERS.find((delimiter) =>
			source.startsWith(delimiter.open, i),
		);
		if (math) {
			const start = i;
			const next = source.indexOf(math.close, i + math.open.length);
			if (next === -1) {
				text += math.open;
				i += math.open.length;
				continue;
			}
			i = next + math.close.length;
			text += source.slice(start, i);
			continue;
		}

		if (source[i] === '$') {
			const start = i;
			const next = source.indexOf('$', i + 1);
			if (next === -1) {
				text += '$';
				i += 1;
				continue;
			}
			i = next + 1;
			text += source.slice(start, i);
			continue;
		}

		if (source.startsWith('{{', i)) {
			const native = /^\{\{c[\d,]+::/.test(source.slice(i));
			if (native) {
				const end = source.indexOf('}}', i + 2);
				if (end === -1) {
					issues.push('Unclosed native cloze marker');
					text += source.slice(i);
					i = source.length;
					continue;
				}
				const marker = source.slice(i, end + 2);
				flush();
				parts.push({
					type: 'native',
					text: marker,
					groups: parseNativeGroups(marker),
				});
				i = end + 2;
				continue;
			}
		}

		if (source[i] === '\\' && i + 1 < source.length) {
			const next = source[i + 1]!;
			if (ESCAPABLE.has(next)) {
				text += next;
				i += 2;
				continue;
			}
		}

		if (source[i] === '{') {
			const start = i;
			let depth = 1;
			let end = -1;
			let nested = false;
			let close: string | null = null;
			for (let j = i + 1; j < source.length; j += 1) {
				const char = source[j];
				if (close !== null) {
					if (close === '$') {
						if (char === '\\') {
							j += 1;
							continue;
						}
						if (char === '$') close = null;
						continue;
					}
					const length = mathCloseLength(source, j, close);
					if (length > 0) {
						close = null;
						j += length - 1;
					}
					continue;
				}
				if (char === '\\') {
					const next = source[j + 1];
					if (next === '(') {
						close = '\\)';
						j += 1;
						continue;
					}
					if (next === '[') {
						close = '\\]';
						j += 1;
						continue;
					}
					j += 1;
					continue;
				}
				const math = mathOpenAt(source, j);
				if (math) {
					close = math.close;
					j += math.length - 1;
					continue;
				}
				if (char === '{') {
					depth += 1;
					nested = true;
					continue;
				}
				if (char === '}') {
					depth -= 1;
					if (depth === 0) {
						end = j;
						break;
					}
				}
			}

			if (end === -1) {
				const fallback = findSimpleMarkerEnd(source, start);
				if (fallback.end !== -1) {
					end = fallback.end;
					nested = fallback.nested;
				}
			}

			if (end === -1) {
				issues.push('Unclosed cloze marker');
				text += source.slice(start);
				i = source.length;
				continue;
			}

			if (nested) {
				issues.push('Nested cloze shorthand is not supported');
				text += source.slice(start, end + 1);
				i = end + 1;
				continue;
			}

			const content = source.slice(start + 1, end);
			const { answer, explicit } = parseExplicit(content);
			const { answer: finalAnswer, hint } = splitHint(answer);
			if (finalAnswer.length === 0) {
				issues.push('Empty cloze marker');
				text += source.slice(start, end + 1);
				i = end + 1;
				continue;
			}

			flush();
			parts.push({ type: 'marker', marker: { answer: finalAnswer, hint, explicit } });
			i = end + 1;
			continue;
		}

		text += source[i];
		i += 1;
	}

	flush();
	return { parts, issues };
}

export function compileCloze(source: string): ClozeCompilation {
	const { parts, issues } = scan(source);
	const used = new Set<number>();

	for (const part of parts) {
		if (part.type === 'marker' && part.marker.explicit !== null) {
			used.add(part.marker.explicit);
		}
	}

	let nextAuto = 1;
	const groups: number[] = [];
	let text = '';

	for (const part of parts) {
		if (part.type === 'text') {
			text += part.text;
			continue;
		}
		if (part.type === 'native') {
			text += part.text;
			groups.push(...part.groups);
			continue;
		}

		let group: number;
		if (part.marker.explicit !== null) {
			group = part.marker.explicit;
		} else {
			while (used.has(nextAuto)) nextAuto += 1;
			group = nextAuto;
			used.add(group);
			nextAuto += 1;
		}

		groups.push(group);
		const hint = part.marker.hint === null ? '' : `::${part.marker.hint}`;
		text += `{{c${group}::${part.marker.answer}${hint}}}`;
	}

	return { text, groups, issues };
}
