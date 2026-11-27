import type { Plugin } from 'obsidian';
import { parseNoteFile, type ParseContext } from '../parser/parse-note';
import type { ResolvedCard } from '../sync/resolution';
import type { CardStatus } from '../types';
import { CardWidgetChild } from './CardWidgetChild';

export interface CardProcessorDeps {
	parseContextFor(path: string): Promise<ParseContext>;
	resolveCard(path: string, lineStart: number): ResolvedCard;
	syncCard(path: string, lineStart: number): Promise<void>;
	openInAnki(cardId: string): Promise<void>;
	statusFor(path: string, lineStart: number): CardStatus | 'unvalidated';
	subscribe(listener: () => void): () => void;
}

export function registerCardProcessor(
	plugin: Plugin,
	deps: CardProcessorDeps,
): void {
	plugin.registerMarkdownCodeBlockProcessor(
		'anki',
		async (source, el, ctx) => {
			const file = ctx.sourcePath;
			const section = ctx.getSectionInfo(el);
			const lineStart = (section?.lineStart ?? 0) + 1;

			let context: ParseContext;
			try {
				context = await deps.parseContextFor(file);
			} catch (error) {
				el.createDiv({
					cls: 'anki-card-error',
					text: error instanceof Error ? error.message : String(error),
				});
				return;
			}

			const parsed = await parseNoteFile(
				`\`\`\`anki\n${source}\n\`\`\``,
				{ ...context, sourcePath: file },
			);
			const resolved = deps.resolveCard(file, lineStart);
			const card = resolved.card ?? parsed.cards[0];
			if (!card) {
				el.createDiv({
					cls: 'anki-card-error',
					text: parsed.issues[0]?.message ?? 'Invalid anki block',
				});
				return;
			}

			card.lineStart = lineStart;
			const status = deps.statusFor(file, lineStart);
			const message =
				parsed.issues[0]?.message ??
				(status === 'unvalidated'
					? 'Connect to Anki to validate this card.'
					: '');

			const child = new CardWidgetChild(el, {
				card,
				status,
				message,
				onSync: () => {
					void deps.syncCard(file, lineStart);
				},
				onOpenAnki: () => {
					if (resolved.cardId) void deps.openInAnki(resolved.cardId);
				},
			});
			ctx.addChild(child);
		},
	);
}
