import { Plugin, TFile } from 'obsidian';
import { normalizeSettings, type PluginSettings } from './settings';
import type { PersistedState } from './types';
import { normalizeState } from './sync/state';
import { SyncService } from './obsidian/sync-service';
import { SettingsTab } from './obsidian/settings-tab';
import { registerCommands } from './obsidian/commands';
import { registerCardProcessor } from './ui/register-card-processor';
import { isRecord } from './utils/guards';

export default class ObsidianToAnkiPlugin extends Plugin {
	settings!: PluginSettings;
	state!: PersistedState;
	service!: SyncService;

	async onload(): Promise<void> {
		const raw: unknown = await this.loadData();
		const data: Record<string, unknown> = isRecord(raw) ? raw : {};
		this.settings = normalizeSettings(
			isRecord(data.settings) ? data.settings : data,
		);
		this.state = normalizeState(data.state);
		this.service = new SyncService(this);

		this.addSettingTab(new SettingsTab(this.app, this));
		registerCommands(this);
		registerCardProcessor(this, {
			parseContextFor: (path) => this.service.parseContextFor(path),
			cardStateAt: (path, lineStart) =>
				this.service.cardStateAt(path, lineStart),
			snapshotAt: (path, lineStart) =>
				this.service.snapshotAt(path, lineStart),
			retryCard: async (cardId, path) => {
				const entry = cardId ? this.state.cards[cardId] : undefined;
				if (cardId && entry?.status === 'needsReview') {
					return this.service.retryNeedsReviewCard(cardId);
				}
				return this.service.syncFile(path);
			},
			editCard: (path, lineStart) =>
				this.service.openCardEditor(path, lineStart),
			openInAnki: (cardId) => this.service.openInAnki(cardId),
			getCompactCards: () => this.settings.compactCards,
			renderMarkdown: (element, markdown, sourcePath) =>
				this.service.renderMarkdown(element, markdown, sourcePath),
			subscribe: (listener) => this.service.subscribe(listener),
		});

		this.registerEvent(
			this.app.vault.on('rename', (file, oldPath) => {
				if (!(file instanceof TFile)) return;
				void this.handleRename(oldPath, file.path);
			}),
		);
	}

	private async handleRename(oldPath: string, newPath: string): Promise<void> {
		const fileEntry = this.state.files[oldPath];
		if (fileEntry) {
			this.state.files[newPath] = { ...fileEntry, path: newPath };
			delete this.state.files[oldPath];
		}
		for (const card of Object.values(this.state.cards)) {
			if (card.file === oldPath) card.file = newPath;
		}
		await this.savePluginData();
	}

	async savePluginData(): Promise<void> {
		await this.saveData({
			settings: this.settings,
			state: this.state,
		});
	}
}
