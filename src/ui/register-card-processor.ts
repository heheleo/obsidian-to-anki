import { Notice, type Plugin } from 'obsidian';
import { parseNoteFile, type ParseContext } from '../parser/parse-note';
import type { ResolvedCard } from '../sync/resolution';
import type { CardStatus } from '../types';
import { CardWidgetChild } from './CardWidgetChild';
import { messageOf } from '../utils/errors';

type CardState = ResolvedCard & { status: CardStatus | 'unvalidated' };

export interface CardProcessorDeps {
	parseContextFor(path: string): ParseContext;
	cardStateAt(path: string, lineStart: number): Promise<CardState>;
	syncCard(path: string): Promise<void>;
	editCard(path: string, lineStart: number): Promise<void>;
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
				context = deps.parseContextFor(file);
			} catch (error) {
				el.createDiv({
					cls: 'anki-card-error',
					text: messageOf(error),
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
			const state =
				lineStart === null
					? null
					: await deps.cardStateAt(file, lineStart);
			const card = state?.card ?? parsed.cards[0];
			if (!card) {
				el.createDiv({
					cls: 'anki-card-error',
					text: parsed.issues[0]?.message ?? 'Invalid anki block',
				});
				return;
			}

			card.lineStart = lineStart ?? card.lineStart;
			const status = state?.status ?? 'unvalidated';
			const cardId = state?.cardId ?? null;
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
					void deps.syncCard(file).catch((error: unknown) => {
						new Notice(
							`Sync failed: ${messageOf(error)}`,
						);
					});
				},
				onEdit: () => {
					if (lineStart === null) {
						new Notice('Block position unavailable; use source mode.');
						return;
					}
					void deps.editCard(file, lineStart).catch((error: unknown) => {
						new Notice(`Could not edit card: ${messageOf(error)}`);
					});
				},
				onOpenAnki: () => {
					if (!cardId) return;
					void deps.openInAnki(cardId).catch((error: unknown) => {
						new Notice(
							`Could not open Anki: ${messageOf(error)}`,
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
