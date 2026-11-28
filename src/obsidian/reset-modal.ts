import { Modal, Notice, Setting, type App } from 'obsidian';
import { messageOf } from '../utils/errors';

export class ResetCardIndexModal extends Modal {
	private readonly onConfirm: () => Promise<void>;
	private confirming = false;

	constructor(app: App, onConfirm: () => Promise<void>) {
		super(app);
		this.onConfirm = onConfirm;
	}

	onOpen(): void {
		const { contentEl } = this;
		contentEl.empty();
		contentEl.createEl('h2', { text: 'Reset card index?' });
		contentEl.createEl('p', {
			text: 'This forgets every UUID-to-Anki-note mapping. The next sync creates new Anki notes for blocks whose cards are still in Anki. Settings, note types, and decks are kept.',
		});

		new Setting(contentEl)
			.addButton((button) =>
				button.setButtonText('Cancel').onClick(() => this.close()),
			)
			.addButton((button) =>
				button
					.setButtonText('Reset index')
					.setDestructive()
					.onClick(async () => {
						if (this.confirming) return;
						this.confirming = true;
						try {
							await this.onConfirm();
							new Notice('Card index cleared');
							this.close();
						} catch (error) {
							new Notice(`Could not reset card index: ${messageOf(error)}`);
						} finally {
							this.confirming = false;
						}
					}),
			);
	}

	onClose(): void {
		this.contentEl.empty();
	}
}
