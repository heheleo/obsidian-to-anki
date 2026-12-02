import { Notice, type Plugin } from 'obsidian';
import { parseNoteFile, type ParseContext } from '../parser/parse-note';
import type { SyncResult } from '../sync/engine';
import { formatSyncReport } from '../sync/report';
import type { ResolvedCard } from '../sync/resolution';
import type { CardStatus, ErrorKind } from '../types';
import { messageOf } from '../utils/errors';
import { CardWidgetChild, type CardWidgetSnapshot } from './CardWidgetChild';

type CardState = ResolvedCard & {
	status: CardStatus | 'unvalidated';
	lastSyncedAt: number | null;
	noteId: string | null;
	error: string | null;
	errorKind: ErrorKind | null;
};

export interface CardProcessorDeps {
	parseContextFor(path: string): ParseContext;
	cardStateAt(path: string, lineStart: number): Promise<CardState>;
	snapshotAt(path: string, lineStart: number): Promise<CardWidgetSnapshot>;
	retryCard(cardId: string | null, path: string): Promise<SyncResult | void>;
	editCard(path: string, lineStart: number): Promise<void>;
	openInAnki(cardId: string): Promise<void>;
	getCompactCards(): boolean;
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
					: '');

			const child = new CardWidgetChild(el, {
				card,
				status,
				message,
				canSync: lineStart !== null,
				compact: deps.getCompactCards(),
				lastSyncedAt: state?.lastSyncedAt ?? null,
				noteId: state?.noteId ?? null,
				error: state?.error ?? null,
				errorKind: state?.errorKind ?? null,
				onSync: () => {
					if (lineStart === null) {
						new Notice('Block position unavailable; use sync vault.');
						return;
					}
					void deps
						.retryCard(cardId, file)
						.then((result) => {
							if (result) {
								new Notice(`Sync: ${formatSyncReport(result)}`);
							}
						})
						.catch((error: unknown) => {
							new Notice(`Sync failed: ${messageOf(error)}`);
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
				snapshotAt:
					lineStart === null
						? undefined
						: () => deps.snapshotAt(file, lineStart),
				getCompact: () => deps.getCompactCards(),
				renderMarkdown: (element, markdown) =>
					deps.renderMarkdown(element, markdown, file),
				subscribe: (listener) => deps.subscribe(listener),
			});
			ctx.addChild(child);
		},
	);
}
