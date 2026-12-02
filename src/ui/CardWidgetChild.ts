import { MarkdownRenderChild } from 'obsidian';
import { mount, unmount } from 'svelte';
import { writable } from 'svelte/store';
import type { CardStatus, ErrorKind, ParsedCard } from '../types';
import CardWidget from './CardWidget.svelte';

export interface CardWidgetSnapshot {
	status: CardStatus | 'unvalidated';
	lastSyncedAt: number | null;
	noteId: string | null;
	error: string | null;
	errorKind: ErrorKind | null;
}

export interface CardWidgetOptions {
	card: ParsedCard;
	status: CardStatus | 'unvalidated';
	message?: string;
	canSync: boolean;
	compact?: boolean;
	lastSyncedAt?: number | null;
	noteId?: string | null;
	error?: string | null;
	errorKind?: ErrorKind | null;
	onSync: () => void;
	onEdit: () => void;
	onOpenAnki: () => void;
	renderMarkdown: (element: HTMLElement, markdown: string) => Promise<void>;
	snapshotAt?: () => Promise<CardWidgetSnapshot>;
	getCompact?: () => boolean;
	subscribe?: (listener: () => void) => () => void;
}

export class CardWidgetChild extends MarkdownRenderChild {
	private readonly options: CardWidgetOptions;
	private readonly status = writable<CardStatus | 'unvalidated'>('new');
	private readonly compact = writable(false);
	private readonly lastSyncedAt = writable<number | null>(null);
	private readonly noteId = writable<string | null>(null);
	private readonly error = writable<string | null>(null);
	private readonly errorKind = writable<ErrorKind | null>(null);
	private component: ReturnType<typeof mount> | null = null;
	private unsubscribe: (() => void) | null = null;
	private refreshSequence = 0;

	constructor(containerEl: HTMLElement, options: CardWidgetOptions) {
		super(containerEl);
		this.options = options;
		this.status.set(options.status);
		this.compact.set(options.getCompact?.() ?? options.compact ?? false);
		this.lastSyncedAt.set(options.lastSyncedAt ?? null);
		this.noteId.set(options.noteId ?? null);
		this.error.set(options.error ?? null);
		this.errorKind.set(options.errorKind ?? null);
	}

	onload(): void {
		this.mountWidget();
		this.unsubscribe =
			this.options.subscribe?.(() => {
				void this.refresh();
			}) ?? null;
	}

	private mountWidget(): void {
		this.component = mount(CardWidget, {
			target: this.containerEl,
			props: {
				card: this.options.card,
				status: this.status,
				message: this.options.message,
				canSync: this.options.canSync,
				compact: this.compact,
				lastSyncedAt: this.lastSyncedAt,
				noteId: this.noteId,
				error: this.error,
				errorKind: this.errorKind,
				onSync: this.options.onSync,
				onEdit: this.options.onEdit,
				onOpenAnki: this.options.onOpenAnki,
				renderMarkdown: this.options.renderMarkdown,
			},
		});
	}

	private async refresh(): Promise<void> {
		const sequence = ++this.refreshSequence;
		const compact = this.options.getCompact?.();
		if (compact !== undefined) this.compact.set(compact);
		if (!this.options.snapshotAt) return;

		try {
			const snapshot = await this.options.snapshotAt();
			if (sequence !== this.refreshSequence) return;
			this.status.set(snapshot.status);
			this.lastSyncedAt.set(snapshot.lastSyncedAt);
			this.noteId.set(snapshot.noteId);
			this.error.set(snapshot.error);
			this.errorKind.set(snapshot.errorKind);
		} catch {
			// Keep the last known snapshot when the file can no longer be read.
		}
	}

	onunload(): void {
		this.unsubscribe?.();
		this.unsubscribe = null;
		if (this.component) {
			void unmount(this.component);
			this.component = null;
		}
		this.containerEl.empty();
	}
}
