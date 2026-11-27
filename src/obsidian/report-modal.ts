import { App, Modal, Setting } from 'obsidian';
import type { SyncResult } from '../sync/engine';
import { formatSyncReport } from '../sync/report';
import type { CardEntry } from '../types';

export class SyncReportModal extends Modal {
	private readonly result: SyncResult;
	private readonly onRetry: ((cardId: string) => Promise<void>) | undefined;

	constructor(
		app: App,
		result: SyncResult,
		onRetry?: (cardId: string) => Promise<void>,
	) {
		super(app);
		this.result = result;
		this.onRetry = onRetry;
	}

	onOpen(): void {
		const { contentEl } = this;
		contentEl.empty();
		contentEl.createEl('h2', { text: 'Sync report' });
		contentEl.createEl('pre', { text: formatSyncReport(this.result) });

		if (this.result.errors.length > 0) {
			contentEl.createEl('h3', { text: 'Errors' });
			const list = contentEl.createEl('ul');
			for (const error of this.result.errors) {
				list.createEl('li', {
					text: error.cardId
						? `${error.cardId}: ${error.message}`
						: error.message,
				});
			}
		}

		if (this.result.ambiguous.length > 0) {
			contentEl.createEl('h3', { text: 'Needs a decision' });
			const list = contentEl.createEl('ul');
			for (const ambiguity of this.result.ambiguous) {
				list.createEl('li', {
					text: `${ambiguity.file}:${ambiguity.lineStart} ${ambiguity.reason}`,
				});
			}
		}

		if (this.result.needsReviewIds.length > 0) {
			contentEl.createEl('h3', { text: 'Outcome unknown' });
			contentEl.createEl('p', {
				text: 'These writes may already have reached Anki. Retrying can duplicate notes.',
			});
			for (const cardId of this.result.needsReviewIds) {
				new Setting(contentEl)
					.setName(cardId)
					.addButton((button) =>
						button.setButtonText('Retry anyway').onClick(async () => {
							await this.onRetry?.(cardId);
							this.close();
						}),
					);
			}
		}
	}

	onClose(): void {
		this.contentEl.empty();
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
					.setWarning()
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
