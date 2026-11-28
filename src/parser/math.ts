const TOKEN_START = '\uE000';
const TOKEN_END = '\uE001';

export interface MathExtraction {
	text: string;
	math: string[];
}

function escapeHtml(value: string): string {
	return value
		.replace(/&/g, '&amp;')
		.replace(/</g, '&lt;')
		.replace(/>/g, '&gt;');
}

function fenceAt(source: string, index: number): number {
	if (index > 0 && source[index - 1] !== '\n') return -1;
	const rest = source.slice(index);
	const open = /^ {0,3}(`{3,}|~{3,})/.exec(rest);
	if (!open) return -1;
	const fence = open[1]!;
	const closing = new RegExp(`^ {0,3}${fence[0]}{${fence.length},}\\s*$`, 'm');
	const bodyStart = index + open[0].length;
	const match = closing.exec(source.slice(bodyStart));
	if (!match) return source.length;
	const lineEnd = source.indexOf('\n', bodyStart + match.index);
	return lineEnd === -1 ? source.length : lineEnd + 1;
}

function inlineCodeAt(source: string, index: number): number {
	let run = 1;
	while (source[index + run] === '`') run += 1;
	const fence = '`'.repeat(run);
	const end = source.indexOf(fence, index + run);
	return end === -1 ? source.length : end + run;
}

function closingDollar(source: string, start: number): number {
	for (let index = start; index < source.length; index += 1) {
		const char = source[index];
		if (char === '\\') {
			index += 1;
			continue;
		}
		if (char === '\n') return -1;
		if (char === '$' && index > start && source[index - 1] !== ' ') {
			return index;
		}
	}
	return -1;
}

export function protectMath(source: string): MathExtraction {
	const math: string[] = [];
	let text = '';
	let index = 0;

	const push = (anki: string): void => {
		text += `${TOKEN_START}${math.length}${TOKEN_END}`;
		math.push(anki);
	};

	while (index < source.length) {
		if (source.startsWith('```', index) || source.startsWith('~~~', index)) {
			const end = fenceAt(source, index);
			if (end > index) {
				text += source.slice(index, end);
				index = end;
				continue;
			}
		}

		const char = source[index]!;
		if (char === '`') {
			const end = inlineCodeAt(source, index);
			text += source.slice(index, end);
			index = end;
			continue;
		}

		if (source.startsWith('\\(', index)) {
			const end = source.indexOf('\\)', index + 2);
			if (end !== -1) {
				push(source.slice(index, end + 2));
				index = end + 2;
				continue;
			}
		}
		if (source.startsWith('\\[', index)) {
			const end = source.indexOf('\\]', index + 2);
			if (end !== -1) {
				push(source.slice(index, end + 2));
				index = end + 2;
				continue;
			}
		}

		if (source.startsWith('$$', index)) {
			const end = source.indexOf('$$', index + 2);
			if (end !== -1) {
				push(`\\[${source.slice(index + 2, end)}\\]`);
				index = end + 2;
				continue;
			}
		}

		if (char === '$' && source[index + 1] !== ' ' && source[index + 1] !== '$') {
			const end = closingDollar(source, index + 1);
			if (end !== -1) {
				push(`\\(${source.slice(index + 1, end)}\\)`);
				index = end + 1;
				continue;
			}
		}

		if (char === '\\' && index + 1 < source.length) {
			text += source.slice(index, index + 2);
			index += 2;
			continue;
		}

		text += char;
		index += 1;
	}

	return { text, math };
}

export function restoreMath(html: string, math: string[]): string {
	return html.replace(
		new RegExp(`${TOKEN_START}(\\d+)${TOKEN_END}`, 'g'),
		(_match, index: string) => escapeHtml(math[Number(index)] ?? ''),
	);
}
