import { App, Notice, PluginSettingTab, Setting } from 'obsidian';
import type ObsidianToAnkiPlugin from '../main';
import { DEFAULT_SETTINGS, parseTagInput } from '../settings';
import { messageOf } from '../utils/errors';

interface ChoiceSettingOptions {
	name: string;
	desc: string;
	values: string[];
	value: string;
	fallback: string;
	bumpRevision?: boolean;
	onChange(value: string): void;
}

export class SettingsTab extends PluginSettingTab {
	private readonly plugin: ObsidianToAnkiPlugin;
	private saveTimer: number | null = null;
	private dirty = false;
	private revisionPending = false;

	constructor(app: App, plugin: ObsidianToAnkiPlugin) {
		super(app, plugin);
		this.plugin = plugin;
		this.plugin.register(() => {
			if (this.saveTimer !== null) window.clearTimeout(this.saveTimer);
		});
	}

	private queueSave(bumpRevision = false): void {
		this.dirty = true;
		this.revisionPending = this.revisionPending || bumpRevision;
		if (this.saveTimer !== null) window.clearTimeout(this.saveTimer);
		this.saveTimer = window.setTimeout(() => void this.flushSave(), 400);
	}

	private async flushSave(): Promise<void> {
		if (this.saveTimer !== null) {
			window.clearTimeout(this.saveTimer);
			this.saveTimer = null;
		}
		if (!this.dirty) return;
		this.dirty = false;
		if (this.revisionPending) {
			this.revisionPending = false;
			this.plugin.settings.configRevision += 1;
		}
		try {
			await this.plugin.savePluginData();
			this.plugin.service.refreshClient();
		} catch (error) {
			new Notice(`Could not save settings: ${messageOf(error)}`);
		}
	}

	hide(): void {
		void this.flushSave();
	}

	private addChoiceSetting(options: ChoiceSettingOptions): void {
		const setting = new Setting(this.containerEl)
			.setName(options.name)
			.setDesc(options.desc);

		if (options.values.length > 0) {
			setting.addDropdown((dropdown) =>
				dropdown
					.addOptions(
						Object.fromEntries(
							options.values.map((value) => [value, value]),
						),
					)
					.setValue(options.value)
					.onChange((value) => {
						options.onChange(value);
						this.queueSave(options.bumpRevision);
					}),
			);
			return;
		}

		setting.addText((text) =>
			text.setValue(options.value).onChange((value) => {
				options.onChange(value.trim() || options.fallback);
				this.queueSave(options.bumpRevision);
			}),
		);
	}

	display(): void {
		const { containerEl } = this;
		containerEl.empty();

		new Setting(containerEl).setName('Connection').setHeading();

		new Setting(containerEl)
			.setName('Endpoint')
			.setDesc('The API v1 endpoint exposed by the Anki add-on.')
			.addText((text) =>
				text
					.setValue(this.plugin.settings.endpoint)
					.onChange((value) => {
						this.plugin.settings.endpoint =
							value.trim() || DEFAULT_SETTINGS.endpoint;
						this.queueSave();
					}),
			);

		new Setting(containerEl)
			.setName('API key')
			.setDesc('Optional. Leave blank when authentication is disabled.')
			.addText((text) => {
				text.inputEl.type = 'password';
				text.setValue(this.plugin.settings.apiKey).onChange((value) => {
					this.plugin.settings.apiKey = value;
					this.queueSave();
				});
			});

		new Setting(containerEl)
			.setName('Test connection')
			.setDesc('Verify the endpoint, API version, and collection access.')
			.addButton((button) =>
				button.setButtonText('Test connection').onClick(async () => {
					try {
						new Notice(await this.plugin.service.testConnection());
					} catch (error) {
						new Notice(messageOf(error));
					}
				}),
			);

		new Setting(containerEl).setName('Defaults').setHeading();

		const models = Object.keys(this.plugin.state.noteTypes).sort();
		this.addChoiceSetting({
			name: 'Default note type',
			desc: 'Used when a block does not set model.',
			values: models,
			value: this.plugin.settings.defaultModel,
			fallback: DEFAULT_SETTINGS.defaultModel,
			bumpRevision: true,
			onChange: (value) => {
				this.plugin.settings.defaultModel = value;
			},
		});

		const decks = Object.keys(this.plugin.state.decks).sort();
		this.addChoiceSetting({
			name: 'Default deck',
			desc: 'Used when a block does not set deck.',
			values: decks,
			value: this.plugin.settings.defaultDeck,
			fallback: DEFAULT_SETTINGS.defaultDeck,
			bumpRevision: true,
			onChange: (value) => {
				this.plugin.settings.defaultDeck = value;
			},
		});

		new Setting(containerEl)
			.setName('Default tags')
			.setDesc('Comma-separated tags added to every synced card.')
			.addText((text) =>
				text
					.setValue(this.plugin.settings.defaultTags.join(', '))
					.onChange((value) => {
						this.plugin.settings.defaultTags = parseTagInput(value);
						this.queueSave(true);
					}),
			);

		new Setting(containerEl)
			.setName('Create missing decks')
			.setDesc('Create a normal deck when a block references one that does not exist.')
			.addToggle((toggle) =>
				toggle
					.setValue(this.plugin.settings.createMissingDecks)
					.onChange((value) => {
						this.plugin.settings.createMissingDecks = value;
						this.queueSave();
					}),
			);

		new Setting(containerEl)
			.setName('Allow duplicate notes')
			.setDesc('When off, Anki rejects cards whose first field already exists.')
			.addToggle((toggle) =>
				toggle
					.setValue(this.plugin.settings.allowDuplicates)
					.onChange((value) => {
						this.plugin.settings.allowDuplicates = value;
						this.queueSave();
					}),
			);

		new Setting(containerEl).setName('Sync').setHeading();

		new Setting(containerEl)
			.setName('Concurrency')
			.setDesc('Maximum parallel Anki updates (1–8).')
			.addSlider((slider) =>
				slider
					.setLimits(1, 8, 1)
					.setValue(this.plugin.settings.concurrency)
					.onChange((value) => {
						this.plugin.settings.concurrency = value;
						this.queueSave();
					}),
			);

		new Setting(containerEl)
			.setName('Recreate notes deleted in Anki')
			.setDesc('When an Anki note is missing, create it again from Obsidian.')
			.addToggle((toggle) =>
				toggle
					.setValue(this.plugin.settings.recreateMissing)
					.onChange((value) => {
						this.plugin.settings.recreateMissing = value;
						this.queueSave();
					}),
			);

		new Setting(containerEl)
			.setName('Debug logging')
			.setDesc('Keep the request envelopes in the developer console when debugging.')
			.addToggle((toggle) =>
				toggle
					.setValue(this.plugin.settings.debugLogging)
					.onChange((value) => {
						this.plugin.settings.debugLogging = value;
						this.queueSave();
					}),
			);
	}
}
