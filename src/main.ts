import { Plugin, TFile } from 'obsidian';
import { normalizeSettings, type PluginSettings } from './settings';
import type { PersistedState } from './types';
import { normalizeState } from './sync/state';
import { SyncService } from './obsidian/sync-service';
import { SettingsTab } from './obsidian/settings-tab';
import { registerCommands } from './obsidian/commands';
import { registerCardProcessor } from './ui/register-card-processor';

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === 'object' && value !== null && !Array.isArray(value);
}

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
			parseContextFor: async (path) => this.service.parseContextFor(path),
			resolveCard: async (path, lineStart) =>
				this.service.resolveAt(path, lineStart),
			syncCard: async (path, lineStart) => {
				await this.service.syncFile(path, lineStart);
			},
			openInAnki: (cardId) => this.service.openInAnki(cardId),
			statusFor: (path, lineStart) => this.service.statusFor(path, lineStart),
			subscribe: (listener) => this.service.subscribe(listener),
		});

		this.registerEvent(
			this.app.vault.on('rename', (file, oldPath) => {
				if (!(file instanceof TFile)) return;
				void this.handleRename(oldPath, file.path);
			}),
		);
		this.registerEvent(
			this.app.vault.on('delete', (file) => {
				if (!(file instanceof TFile)) return;
				void this.handleDelete(file.path);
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

	private async handleDelete(path: string): Promise<void> {
		delete this.state.files[path];
		for (const card of Object.values(this.state.cards)) {
			if (card.file === path) card.status = 'orphaned';
		}
		await this.savePluginData();
	}

	async saveSettings(): Promise<void> {
		await this.savePluginData();
	}

	async savePluginData(): Promise<void> {
		await this.saveData({
			settings: this.settings,
			state: this.state,
		});
	}
}
