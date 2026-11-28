import { MarkdownRenderChild } from 'obsidian';
import { mount, unmount } from 'svelte';
import { writable } from 'svelte/store';
import type { CardStatus, ParsedCard } from '../types';
import CardWidget from './CardWidget.svelte';

export interface CardWidgetOptions {
	card: ParsedCard;
	status: CardStatus | 'unvalidated';
	message?: string;
	canSync: boolean;
	onSync: () => void;
	onEdit: () => void;
	onOpenAnki: () => void;
	renderMarkdown: (element: HTMLElement, markdown: string) => Promise<void>;
	refreshStatus?: () => Promise<CardStatus | 'unvalidated'>;
	subscribe?: (listener: () => void) => () => void;
}

export class CardWidgetChild extends MarkdownRenderChild {
	private readonly options: CardWidgetOptions;
	private readonly status = writable<CardStatus | 'unvalidated'>(
		'new',
	);
	private component: ReturnType<typeof mount> | null = null;
	private unsubscribe: (() => void) | null = null;

	constructor(containerEl: HTMLElement, options: CardWidgetOptions) {
		super(containerEl);
		this.options = options;
		this.status.set(options.status);
	}

	onload(): void {
		this.mountWidget();
		this.unsubscribe = this.options.subscribe?.(() => {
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
				onSync: this.options.onSync,
				onEdit: this.options.onEdit,
				onOpenAnki: this.options.onOpenAnki,
				renderMarkdown: this.options.renderMarkdown,
			},
		});
	}

	private async refresh(): Promise<void> {
		if (!this.options.refreshStatus) return;
		this.status.set(await this.options.refreshStatus());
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
