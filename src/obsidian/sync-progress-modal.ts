import { Modal, type App } from 'obsidian';
import { mount, unmount } from 'svelte';
import type { Readable } from 'svelte/store';
import type { SyncProgress } from '../sync/progress';
import SyncProgressView from '../ui/progress/SyncProgress.svelte';

export class SyncProgressModal extends Modal {
	private readonly progress: Readable<SyncProgress | null>;
	private readonly title: string;
	private view: Record<string, unknown> | null = null;

	constructor(
		app: App,
		progress: Readable<SyncProgress | null>,
		title: string,
	) {
		super(app);
		this.progress = progress;
		this.title = title;
	}

	onOpen(): void {
		this.modalEl.setCssProps({ width: 'min(560px, 94vw)' });
		this.contentEl.empty();
		this.contentEl.addClass('anki-progress-modal');
		this.view = mount(SyncProgressView, {
			target: this.contentEl,
			props: {
				progress: this.progress,
				title: this.title,
			},
		});
	}

	onClose(): void {
		const view = this.view;
		this.view = null;
		if (view) void unmount(view);
		this.contentEl.empty();
		this.contentEl.removeClass('anki-progress-modal');
	}
}
