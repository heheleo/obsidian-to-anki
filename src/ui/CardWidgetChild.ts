import { MarkdownRenderChild } from 'obsidian';
import { mount, unmount } from 'svelte';
import type { CardStatus, ParsedCard } from '../types';
import CardWidget from './CardWidget.svelte';

export interface CardWidgetOptions {
	card: ParsedCard;
	status: CardStatus | 'unvalidated';
	message?: string;
	onSync: () => void;
	onOpenAnki: () => void;
}

export class CardWidgetChild extends MarkdownRenderChild {
	private readonly options: CardWidgetOptions;
	private component: ReturnType<typeof mount> | null = null;

	constructor(containerEl: HTMLElement, options: CardWidgetOptions) {
		super(containerEl);
		this.options = options;
	}

	onload(): void {
		this.component = mount(CardWidget, {
			target: this.containerEl,
			props: {
				card: this.options.card,
				status: this.options.status,
				message: this.options.message,
				onSync: this.options.onSync,
				onOpenAnki: this.options.onOpenAnki,
			},
		});
	}

	onunload(): void {
		if (this.component) {
			void unmount(this.component);
			this.component = null;
		}
		this.containerEl.empty();
	}
}
