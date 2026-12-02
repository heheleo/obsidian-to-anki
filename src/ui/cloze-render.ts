import type { ClozeSegment } from './cloze-display';

export interface ClozeToken {
	answer: string;
	hint: string | null;
	group: number;
}

export interface ClozeMarkdown {
	markdown: string;
	tokens: Map<string, ClozeToken>;
}

const TOKEN_START = '\uE000';
const TOKEN_END = '\uE001';

/**
 * Builds Markdown with one private-use token per deletion. The token survives
 * Markdown rendering (including emphasis, links, and math), then the DOM pass
 * swaps it for a blank or an answer span.
 */
export function buildClozeMarkdown(
	segments: ClozeSegment[],
	revealed: boolean,
): ClozeMarkdown {
	const tokens = new Map<string, ClozeToken>();
	let markdown = '';
	let index = 0;

	for (const segment of segments) {
		if (segment.type === 'text') {
			markdown += segment.text;
			continue;
		}
		const token = `${TOKEN_START}${index}${TOKEN_END}`;
		index += 1;
		tokens.set(token, {
			answer: segment.answer,
			hint: segment.hint,
			group: segment.group,
		});
		markdown += token;
	}

	// `revealed` is intentionally not used for the token text: the painter
	// decides whether the token becomes a blank or an answer, so the Markdown
	// layout stays identical between the two states.
	void revealed;
	return { markdown, tokens };
}
