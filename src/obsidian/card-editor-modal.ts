import { Modal, type App } from 'obsidian';
import { mount, unmount } from 'svelte';
import type { NoteTypeKind } from '../types';
import CardEditor from '../ui/editor/CardEditor.svelte';

export interface CardEditorOptions {
	kind: NoteTypeKind;
	clozeField: string | null;
	fieldNames: string[];
	values: Record<string, string>;
	model: string;
	deck: string;
	file: string;
	preview(element: HTMLElement, markdown: string): Promise<void>;
	save(values: Record<string, string>): Promise<void>;
}

interface CardEditorInstance {
	requestClose(): boolean;
}

export class CardEditorModal extends Modal {
	private readonly options: CardEditorOptions;
	private editor: CardEditorInstance | null = null;
	private bypassGuard = false;

	constructor(app: App, options: CardEditorOptions) {
		super(app);
		this.options = options;
	}

	onOpen(): void {
		this.modalEl.setCssProps({ width: 'min(920px, 94vw)' });
		this.contentEl.empty();
		this.contentEl.addClass('anki-editor-modal');
		this.bypassGuard = false;
		// The `*.svelte` shim does not describe component exports for plain
		// tsc; Svelte 5 `mount` returns them at runtime.
		this.editor = mount(CardEditor, {
			target: this.contentEl,
			props: {
				kind: this.options.kind,
				clozeField: this.options.clozeField,
				fieldNames: this.options.fieldNames,
				values: this.options.values,
				model: this.options.model,
				deck: this.options.deck,
				file: this.options.file,
				preview: (element: HTMLElement, markdown: string) =>
					this.options.preview(element, markdown),
				save: (values: Record<string, string>) =>
					this.options.save(values),
				onClose: () => this.close(),
				forceClose: () => this.forceClose(),
			},
		}) as unknown as CardEditorInstance;
	}

	override close(): void {
		if (!this.bypassGuard && this.editor?.requestClose()) return;
		super.close();
	}

	private forceClose(): void {
		this.bypassGuard = true;
		super.close();
	}

	onClose(): void {
		const editor = this.editor;
		this.editor = null;
		if (editor) void unmount(editor);
		this.contentEl.empty();
		this.contentEl.removeClass('anki-editor-modal');
		this.bypassGuard = false;
	}
}
