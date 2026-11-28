export const CARD_ID_PATTERN =
	'[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}';

export const CARD_ID_RE = new RegExp(`^${CARD_ID_PATTERN}$`);

const CARD_ID_COMMENT_RE = new RegExp(
	`^\\s*<!--\\s*anki-card\\s*:\\s*(.*?)\\s*-->\\s*$`,
);

export function isCardId(value: string): boolean {
	return CARD_ID_RE.test(value);
}

export function formatCardIdComment(id: string): string {
	if (!isCardId(id)) throw new Error('Invalid anki-card ID');
	return `<!-- anki-card: ${id.toLowerCase()} -->`;
}

export function parseCardIdLine(
	line: string,
): { id: string } | { error: string } | null {
	const match = CARD_ID_COMMENT_RE.exec(line);
	if (!match) return null;
	const value = (match[1] ?? '').trim();
	if (!isCardId(value)) return { error: 'Invalid anki-card ID' };
	return { id: value.toLowerCase() };
}
