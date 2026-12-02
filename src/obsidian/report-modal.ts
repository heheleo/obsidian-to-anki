import { Modal, Setting, type App } from 'obsidian';
import { mount, unmount } from 'svelte';
import type { SyncResult } from '../sync/engine';
import { buildReportModel } from '../sync/report-view';
import type { CardEntry } from '../types';
import SyncFailure from '../ui/report/SyncFailure.svelte';
import SyncReport from '../ui/report/SyncReport.svelte';

export interface SyncReportActions {
	retry(ids: string[]): void;
	retryCard(cardId: string): void;
	editCard(cardId: string): void;
	openInAnki(cardId: string): void;
	openNote(path: string): void;
	testConnection(): void;
}

export interface SyncReportOptions {
	result: SyncResult;
	lookup: (cardId: string) => CardEntry | undefined;
	durationMs: number;
	actions: SyncReportActions;
}

export interface SyncFailureOptions {
	title: string;
	message: string;
	endpoint: string;
	offline: boolean;
	onTestConnection: () => void;
}

export class SyncReportModal extends Modal {
	private readonly options: SyncReportOptions;
	private view: Record<string, unknown> | null = null;

	constructor(app: App, options: SyncReportOptions) {
		super(app);
		this.options = options;
	}

	onOpen(): void {
		this.modalEl.setCssProps({ width: 'min(660px, 94vw)' });
		this.contentEl.empty();
		this.contentEl.addClass('anki-report-modal');
		const model = buildReportModel(
			this.options.result,
			this.options.lookup,
			this.options.durationMs,
		);
		this.view = mount(SyncReport, {
			target: this.contentEl,
			props: {
				model,
				onRetry: (ids: string[]) => this.options.actions.retry(ids),
				onRetryCard: (cardId: string) =>
					this.options.actions.retryCard(cardId),
				onEditCard: (cardId: string) =>
					this.options.actions.editCard(cardId),
				onOpenInAnki: (cardId: string) =>
					this.options.actions.openInAnki(cardId),
				onOpenNote: (path: string) =>
					this.options.actions.openNote(path),
				onTestConnection: () =>
					this.options.actions.testConnection(),
				onClose: () => this.close(),
			},
		});
	}

	onClose(): void {
		const view = this.view;
		this.view = null;
		if (view) void unmount(view);
		this.contentEl.empty();
		this.contentEl.removeClass('anki-report-modal');
	}
}

export class SyncFailureModal extends Modal {
	private readonly options: SyncFailureOptions;
	private view: Record<string, unknown> | null = null;

	constructor(app: App, options: SyncFailureOptions) {
		super(app);
		this.options = options;
	}

	onOpen(): void {
		this.modalEl.setCssProps({ width: 'min(560px, 94vw)' });
		this.contentEl.empty();
		this.contentEl.addClass('anki-failure-modal');
		this.view = mount(SyncFailure, {
			target: this.contentEl,
			props: {
				title: this.options.title,
				message: this.options.message,
				endpoint: this.options.endpoint,
				offline: this.options.offline,
				onTestConnection: () => this.options.onTestConnection(),
				onClose: () => this.close(),
			},
		});
	}

	onClose(): void {
		const view = this.view;
		this.view = null;
		if (view) void unmount(view);
		this.contentEl.empty();
		this.contentEl.removeClass('anki-failure-modal');
	}
}

export class OrphanCleanupModal extends Modal {
	private readonly entries: CardEntry[];
	private readonly onConfirm: (entries: CardEntry[]) => Promise<void>;

	constructor(
		app: App,
		entries: CardEntry[],
		onConfirm: (entries: CardEntry[]) => Promise<void>,
	) {
		super(app);
		this.entries = entries;
		this.onConfirm = onConfirm;
	}

	onOpen(): void {
		const { contentEl } = this;
		contentEl.empty();
		contentEl.createEl('h2', { text: 'Clean up orphaned Anki notes' });
		contentEl.createEl('p', {
			text: `${this.entries.length} local card(s) have no matching block. This deletes their Anki notes.`,
		});
		const list = contentEl.createEl('ul');
		for (const entry of this.entries.slice(0, 50)) {
			list.createEl('li', {
				text: `${entry.preview || entry.id} — ${entry.deck}`,
			});
		}

		new Setting(contentEl)
			.addButton((button) =>
				button.setButtonText('Cancel').onClick(() => this.close()),
			)
			.addButton((button) =>
				button
					.setButtonText('Delete notes')
					.setDestructive()
					.onClick(async () => {
						await this.onConfirm(this.entries);
						this.close();
					}),
			);
	}

	onClose(): void {
		this.contentEl.empty();
	}
}
