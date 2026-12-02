import type { ClozeToken } from './cloze-render';

const TOKEN_PATTERN = /\uE000(\d+)\uE001/g;

type AnswerRenderer = (
	element: HTMLElement,
	markdown: string,
) => Promise<void>;

export interface PaintedCloze {
	span: HTMLSpanElement;
	token: ClozeToken;
	/** Cloned rendered answer nodes, reused on later reveals. */
	answerNodes: Node[] | null;
	revealed: boolean;
	version: number;
}

function hasClozeToken(text: string): boolean {
	return text.includes('\uE000') && text.includes('\uE001');
}

/**
 * Plain answers do not need Obsidian's Markdown renderer. Keeping this fast
 * path is what makes most reveal clicks feel instant.
 */
function needsAnswerRender(answer: string): boolean {
	return (
		answer.includes('$') ||
		answer.includes('\\') ||
		answer.includes('`') ||
		answer.includes('*') ||
		answer.includes('_') ||
		answer.includes('[') ||
		answer.includes(']') ||
		answer.includes('<') ||
		answer.includes('>')
	);
}

function blankText(token: ClozeToken): string {
	// An empty inline-block collapses to zero height, which leaves only the
	// bottom border visible. A non-breaking space gives the blank its line box.
	return token.hint ? `[${token.hint}]` : '\u00a0';
}

function paintHidden(record: PaintedCloze): void {
	record.span.className = 'anki-cloze-blank';
	record.span.textContent = blankText(record.token);
}

/**
 * MarkdownRenderer wraps plain inline text in a paragraph. That paragraph
 * inside an inline answer span causes an unwanted line break, so unwrap a
 * single paragraph after rendering.
 */
function unwrapSingleParagraph(span: HTMLSpanElement): void {
	const only = span.firstElementChild;
	if (span.children.length !== 1 || only?.tagName !== 'P') return;
	const paragraph = only as HTMLElement;
	while (paragraph.firstChild) {
		span.insertBefore(paragraph.firstChild, paragraph);
	}
	paragraph.remove();
}

function cloneNodes(span: HTMLElement): Node[] {
	return Array.from(span.childNodes, (node) => node.cloneNode(true));
}

function restoreNodes(span: HTMLSpanElement, nodes: Node[]): void {
	span.textContent = '';
	for (const node of nodes) span.append(node.cloneNode(true));
}

/** Updates existing spans without re-rendering the surrounding Markdown. */
export async function setClozeRevealed(
	records: PaintedCloze[],
	revealed: boolean,
	renderAnswer?: AnswerRenderer,
): Promise<void> {
	for (const record of records) {
		const version = ++record.version;
		record.revealed = revealed;

		if (!revealed) {
			paintHidden(record);
			continue;
		}

		record.span.className = 'anki-cloze-answer';
		if (record.answerNodes) {
			restoreNodes(record.span, record.answerNodes);
			continue;
		}

		const answer = record.token.answer;
		if (!renderAnswer || !needsAnswerRender(answer)) {
			record.span.textContent = answer;
			continue;
		}

		try {
			record.span.textContent = '';
			await renderAnswer(record.span, answer);
			if (record.version !== version) {
				if (!record.revealed) paintHidden(record);
				continue;
			}
			unwrapSingleParagraph(record.span);
			record.answerNodes = cloneNodes(record.span);
		} catch {
			if (record.version !== version) {
				if (!record.revealed) paintHidden(record);
				continue;
			}
			record.span.textContent = answer;
		}
	}
}

/**
 * Replaces private-use cloze tokens in rendered Markdown text nodes. Tokens
 * start hidden; answers are rendered lazily through the caller's Markdown
 * renderer so math and inline formatting inside a deletion still work.
 */
export async function paintClozeTokens(
	root: HTMLElement,
	tokens: Map<string, ClozeToken>,
	revealed: boolean,
	renderAnswer?: AnswerRenderer,
): Promise<PaintedCloze[]> {
	const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
	const nodes: Text[] = [];
	while (walker.nextNode()) {
		const node = walker.currentNode;
		if (
			node.instanceOf(Text) &&
			TOKEN_PATTERN.test(node.data) &&
			!node.parentElement?.closest('code, pre')
		) {
			nodes.push(node);
		}
		TOKEN_PATTERN.lastIndex = 0;
	}

	const records: PaintedCloze[] = [];
	for (const node of nodes) {
		if (!hasClozeToken(node.data)) continue;
		const fragment = createFragment();
		const parts = node.data.split(TOKEN_PATTERN);
		// split() interleaves text and captured indexes: text, index, text…
		parts.forEach((part, position) => {
			if (position % 2 === 0) {
				if (part) fragment.append(part);
				return;
			}
			const token = [...tokens.values()][Number(part)];
			if (!token) return;
			const span = createSpan();
			span.className = 'anki-cloze-blank';
			span.textContent = blankText(token);
			records.push({
				span,
				token,
				answerNodes: null,
				revealed: false,
				version: 0,
			});
			fragment.append(span);
		});
		node.replaceWith(fragment);
	}

	await setClozeRevealed(records, revealed, renderAnswer);
	return records;
}
