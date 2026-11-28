export type ClozeSegment =
	| { type: 'text'; text: string }
	| { type: 'cloze'; answer: string; hint: string | null; group: number };

export function parseClozeDisplay(compiled: string): ClozeSegment[] {
	const segments: ClozeSegment[] = [];
	const pattern = /{{c(\d+)::([\s\S]*?)}}/g;
	let lastIndex = 0;

	for (;;) {
		const match = pattern.exec(compiled);
		if (!match) break;
		if (match.index > lastIndex) {
			segments.push({
				type: 'text',
				text: compiled.slice(lastIndex, match.index),
			});
		}

		const content = match[2] ?? '';
		const separator = content.indexOf('::');
		const answer = separator === -1 ? content : content.slice(0, separator);
		const hint = separator === -1 ? null : content.slice(separator + 2);
		segments.push({
			type: 'cloze',
			answer,
			hint,
			group: Number(match[1]),
		});
		lastIndex = match.index + match[0].length;
	}

	if (lastIndex < compiled.length) {
		segments.push({ type: 'text', text: compiled.slice(lastIndex) });
	}

	return segments;
}

export function clozePreview(
	segments: ClozeSegment[],
	revealed: boolean,
): string {
	return segments
		.map((segment) =>
			segment.type === 'text'
				? segment.text
				: revealed
					? segment.answer
					: `[${segment.hint ?? '...'}]`,
		)
		.join('');
}
