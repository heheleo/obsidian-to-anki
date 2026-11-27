import { App, Notice, PluginSettingTab, Setting } from 'obsidian';
import type ObsidianToAnkiPlugin from '../main';

export class SettingsTab extends PluginSettingTab {
	private readonly plugin: ObsidianToAnkiPlugin;

	constructor(app: App, plugin: ObsidianToAnkiPlugin) {
		super(app, plugin);
		this.plugin = plugin;
	}

	private async save(bumpRevision = false): Promise<void> {
		if (bumpRevision) {
			this.plugin.settings.configRevision += 1;
		}
		await this.plugin.saveSettings();
		this.plugin.service.refreshClient();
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
					.onChange(async (value) => {
						this.plugin.settings.endpoint =
							value.trim() || 'http://127.0.0.1:8765/api/v1';
						await this.save();
					}),
			);

		new Setting(containerEl)
			.setName('API key')
			.setDesc('Optional. Leave blank when authentication is disabled.')
			.addText((text) => {
				text.inputEl.type = 'password';
				text.setValue(this.plugin.settings.apiKey).onChange(async (value) => {
					this.plugin.settings.apiKey = value;
					await this.save();
				});
			});

		new Setting(containerEl)
			.setName('Test connection')
			.setDesc('Verify the endpoint, API version, and collection access.')
			.addButton((button) =>
				button.setButtonText('Test connection').onClick(async () => {
					try {
						const message = await this.plugin.service.testConnection();
						new Notice(message);
					} catch (error) {
						new Notice(
							error instanceof Error ? error.message : String(error),
						);
					}
				}),
			);

		new Setting(containerEl).setName('Defaults').setHeading();

		const models = Object.keys(this.plugin.state.noteTypes).sort();
		const modelSetting = new Setting(containerEl)
			.setName('Default note type')
			.setDesc('Used when a block does not set model.');
		if (models.length > 0) {
			modelSetting.addDropdown((dropdown) =>
				dropdown
					.addOptions(
						Object.fromEntries(models.map((model) => [model, model])),
					)
					.setValue(this.plugin.settings.defaultModel)
					.onChange(async (value) => {
						this.plugin.settings.defaultModel = value;
						await this.save(true);
					}),
			);
		} else {
			modelSetting.addText((text) =>
				text
					.setValue(this.plugin.settings.defaultModel)
					.onChange(async (value) => {
						this.plugin.settings.defaultModel = value.trim() || 'Basic';
						await this.save(true);
					}),
			);
		}

		const decks = Object.keys(this.plugin.state.decks).sort();
		const deckSetting = new Setting(containerEl)
			.setName('Default deck')
			.setDesc('Used when a block does not set deck.');
		if (decks.length > 0) {
			deckSetting.addDropdown((dropdown) =>
				dropdown
					.addOptions(Object.fromEntries(decks.map((deck) => [deck, deck])))
					.setValue(this.plugin.settings.defaultDeck)
					.onChange(async (value) => {
						this.plugin.settings.defaultDeck = value;
						await this.save(true);
					}),
			);
		} else {
			deckSetting.addText((text) =>
				text
					.setValue(this.plugin.settings.defaultDeck)
					.onChange(async (value) => {
						this.plugin.settings.defaultDeck = value.trim() || 'Default';
						await this.save(true);
					}),
			);
		}

		new Setting(containerEl)
			.setName('Default tags')
			.setDesc('Comma-separated tags added to every synced card.')
			.addText((text) =>
				text
					.setValue(this.plugin.settings.defaultTags.join(', '))
					.onChange(async (value) => {
						this.plugin.settings.defaultTags = value
							.split(',')
							.map((tag) => tag.trim())
							.filter((tag) => tag.length > 0);
						await this.save(true);
					}),
			);

		new Setting(containerEl)
			.setName('Create missing decks')
			.setDesc('Create a normal deck when a block references one that does not exist.')
			.addToggle((toggle) =>
				toggle
					.setValue(this.plugin.settings.createMissingDecks)
					.onChange(async (value) => {
						this.plugin.settings.createMissingDecks = value;
						await this.save();
					}),
			);

		new Setting(containerEl)
			.setName('Allow duplicate notes')
			.setDesc('When off, Anki rejects cards whose first field already exists.')
			.addToggle((toggle) =>
				toggle
					.setValue(this.plugin.settings.allowDuplicates)
					.onChange(async (value) => {
						this.plugin.settings.allowDuplicates = value;
						await this.save();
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
					.onChange(async (value) => {
						this.plugin.settings.concurrency = value;
						await this.save();
					}),
			);

		new Setting(containerEl)
			.setName('Recreate notes deleted in Anki')
			.setDesc('When an Anki note is missing, create it again from Obsidian.')
			.addToggle((toggle) =>
				toggle
					.setValue(this.plugin.settings.recreateMissing)
					.onChange(async (value) => {
						this.plugin.settings.recreateMissing = value;
						await this.save();
					}),
			);

		new Setting(containerEl)
			.setName('Debug logging')
			.setDesc('Keep the envelope details in the developer console when debugging.')
			.addToggle((toggle) =>
				toggle
					.setValue(this.plugin.settings.debugLogging)
					.onChange(async (value) => {
						this.plugin.settings.debugLogging = value;
						await this.save();
					}),
			);
	}
}
