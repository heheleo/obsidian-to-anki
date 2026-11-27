import { Notice, type Plugin } from 'obsidian';
import { parseNoteFile, type ParseContext } from '../parser/parse-note';
import type { ResolvedCard } from '../sync/resolution';
import type { CardStatus } from '../types';
import { CardWidgetChild } from './CardWidgetChild';

export interface CardProcessorDeps {
	parseContextFor(path: string): Promise<ParseContext>;
	resolveCard(path: string, lineStart: number): Promise<ResolvedCard>;
	syncCard(path: string, lineStart: number): Promise<void>;
	openInAnki(cardId: string): Promise<void>;
	statusFor(path: string, lineStart: number): Promise<CardStatus | 'unvalidated'>;
	renderMarkdown(
		element: HTMLElement,
		markdown: string,
		sourcePath: string,
	): Promise<void>;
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
			const lineStart = section ? section.lineStart + 1 : null;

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

			if (context.noteTypes.size === 0) {
				el.createDiv({
					cls: 'anki-card-error',
					text: 'Connect to Anki to validate this card.',
				});
				return;
			}

			const parsed = await parseNoteFile(
				`\`\`\`anki\n${source}\n\`\`\``,
				{ ...context, sourcePath: file },
			);
			const resolved =
				lineStart === null
					? { card: null, cardId: null, confidence: 'none' as const }
					: await deps.resolveCard(file, lineStart);
			const card = resolved.card ?? parsed.cards[0];
			if (!card) {
				el.createDiv({
					cls: 'anki-card-error',
					text: parsed.issues[0]?.message ?? 'Invalid anki block',
				});
				return;
			}

			card.lineStart = lineStart ?? card.lineStart;
			const status =
				lineStart === null
					? 'unvalidated'
					: await deps.statusFor(file, lineStart);
			const message =
				parsed.issues[0]?.message ??
				(lineStart === null
					? 'Block position unavailable. Use Sync vault.'
					: status === 'unvalidated'
						? 'Connect to Anki to validate this card.'
						: '');

			const child = new CardWidgetChild(el, {
				card,
				status,
				message,
				canSync: lineStart !== null,
				onSync: () => {
					if (lineStart === null) {
						new Notice('Block position unavailable; use sync vault.');
						return;
					}
					void deps.syncCard(file, lineStart).catch((error: unknown) => {
						new Notice(
							`Sync failed: ${error instanceof Error ? error.message : String(error)}`,
						);
					});
				},
				onOpenAnki: () => {
					if (!resolved.cardId) return;
					void deps.openInAnki(resolved.cardId).catch((error: unknown) => {
						new Notice(
							`Could not open Anki: ${error instanceof Error ? error.message : String(error)}`,
						);
					});
				},
				refreshStatus:
					lineStart === null
						? undefined
						: () => deps.statusFor(file, lineStart),
				renderMarkdown: (element, markdown) =>
					deps.renderMarkdown(element, markdown, file),
				subscribe: (listener) => deps.subscribe(listener),
			});
			ctx.addChild(child);
		},
	);
}
