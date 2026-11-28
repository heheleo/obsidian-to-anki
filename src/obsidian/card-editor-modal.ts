import { Modal, Notice, Setting, type App } from 'obsidian';
import { messageOf } from '../utils/errors';

export interface CardEditorOptions {
	fieldNames: string[];
	values: Record<string, string>;
	preview(element: HTMLElement, markdown: string): Promise<void>;
	save(values: Record<string, string>): Promise<void>;
}

export class CardEditorModal extends Modal {
	private readonly options: CardEditorOptions;
	private readonly inputs = new Map<string, HTMLTextAreaElement>();
	private previewEl!: HTMLElement;
	private previewLabel!: HTMLElement;
	private previewField = '';
	private previewToken = 0;
	private previewTimer: number | null = null;
	private saving = false;

	constructor(app: App, options: CardEditorOptions) {
		super(app);
		this.options = options;
	}

	onOpen(): void {
		const { contentEl } = this;
		contentEl.empty();
		contentEl.addClass('anki-editor');
		contentEl.createEl('h2', { text: 'Edit card' });
		contentEl.createEl('p', {
			cls: 'anki-editor-hint',
			text: 'Save writes the card block. Sync afterwards to update Anki.',
		});

		const fields = contentEl.createDiv({ cls: 'anki-editor-fields' });
		for (const name of this.options.fieldNames) {
			const wrap = fields.createDiv({ cls: 'anki-editor-field' });
			wrap.createEl('label', { text: name });
			const input = wrap.createEl('textarea', {
				cls: 'anki-editor-input',
			});
			input.value = this.options.values[name] ?? '';
			input.rows = name === this.options.fieldNames[0] ? 5 : 3;
			input.addEventListener('input', () => this.schedulePreview(name));
			input.addEventListener('focus', () => this.schedulePreview(name));
			this.inputs.set(name, input);
		}

		contentEl.createEl('h3', { text: 'Preview' });
		this.previewLabel = contentEl.createDiv({
			cls: 'anki-editor-preview-label',
			text: this.options.fieldNames[0] ?? '',
		});
		this.previewEl = contentEl.createDiv({ cls: 'anki-editor-preview' });
		this.previewField = this.options.fieldNames[0] ?? '';
		void this.renderPreview();

		new Setting(contentEl)
			.addButton((button) =>
				button.setButtonText('Cancel').onClick(() => this.close()),
			)
			.addButton((button) =>
				button
					.setButtonText('Save')
					.setCta()
					.onClick(() => void this.save()),
			);

		this.inputs.get(this.previewField)?.focus();
	}

	private schedulePreview(field: string): void {
		this.previewField = field;
		this.previewLabel.setText(field);
		if (this.previewTimer !== null) window.clearTimeout(this.previewTimer);
		this.previewTimer = window.setTimeout(() => {
			this.previewTimer = null;
			void this.renderPreview();
		}, 120);
	}

	private async renderPreview(): Promise<void> {
		const field = this.previewField;
		const value = this.inputs.get(field)?.value ?? '';
		const token = ++this.previewToken;
		this.previewEl.empty();
		try {
			await this.options.preview(this.previewEl, value);
		} catch (error) {
			if (token !== this.previewToken) return;
			this.previewEl.createEl('p', {
				cls: 'anki-editor-error',
				text: `Preview failed: ${messageOf(error)}`,
			});
		}
	}

	private async save(): Promise<void> {
		if (this.saving) return;
		this.saving = true;
		const values: Record<string, string> = {};
		for (const [name, input] of this.inputs) values[name] = input.value;
		try {
			await this.options.save(values);
			new Notice('Card saved. Sync when ready.');
			this.close();
		} catch (error) {
			new Notice(`Could not save card: ${messageOf(error)}`);
		} finally {
			this.saving = false;
		}
	}

	onClose(): void {
		if (this.previewTimer !== null) window.clearTimeout(this.previewTimer);
		this.contentEl.empty();
	}
}
