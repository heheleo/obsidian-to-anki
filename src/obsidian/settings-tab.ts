import {
	App,
	Notice,
	PluginSettingTab,
	type SettingDefinitionItem,
} from 'obsidian';
import type ObsidianToAnkiPlugin from '../main';
import { DEFAULT_SETTINGS, parseTagInput } from '../settings';
import { messageOf } from '../utils/errors';
import { ResetCardIndexModal } from './reset-modal';

function optionsFor(values: string[], fallback: string): Record<string, string> {
	const unique = new Set(values.filter((value) => value.length > 0));
	unique.add(fallback);
	return Object.fromEntries([...unique].sort().map((value) => [value, value]));
}

export class SettingsTab extends PluginSettingTab {
	private readonly plugin: ObsidianToAnkiPlugin;

	constructor(app: App, plugin: ObsidianToAnkiPlugin) {
		super(app, plugin);
		this.plugin = plugin;
	}

	getControlValue(key: string): unknown {
		return (this.plugin.settings as unknown as Record<string, unknown>)[key];
	}

	async setControlValue(key: string, value: unknown): Promise<void> {
		const settings = this.plugin.settings as unknown as Record<
			string,
			unknown
		>;
		let next = value;

		if (key === 'endpoint') {
			next =
				typeof value === 'string' && value.trim().length > 0
					? value.trim()
					: DEFAULT_SETTINGS.endpoint;
		} else if (key === 'apiKey') {
			next = typeof value === 'string' ? value : '';
		} else if (key === 'defaultModel' || key === 'defaultDeck') {
			next =
				typeof value === 'string' && value.trim().length > 0
					? value.trim()
					: DEFAULT_SETTINGS[
							key === 'defaultModel' ? 'defaultModel' : 'defaultDeck'
						];
			settings.configRevision =
				((settings.configRevision as number) ?? 0) + 1;
		} else if (key === 'concurrency') {
			const numeric = typeof value === 'number' ? value : Number(value);
			next = Number.isFinite(numeric)
				? Math.min(8, Math.max(1, Math.trunc(numeric)))
				: DEFAULT_SETTINGS.concurrency;
		} else if (
			key === 'createMissingDecks' ||
			key === 'allowDuplicates' ||
			key === 'recreateMissing' ||
			key === 'debugLogging' ||
			key === 'compactCards'
		) {
			next = Boolean(value);
		}

		settings[key] = next;
		try {
			await this.plugin.savePluginData();
			this.plugin.service.refreshClient();
			this.plugin.service.refreshUi();
		} catch (error) {
			new Notice(`Could not save settings: ${messageOf(error)}`);
		}
	}

	private async persistTags(value: string): Promise<void> {
		this.plugin.settings.defaultTags = parseTagInput(value);
		this.plugin.settings.configRevision += 1;
		try {
			await this.plugin.savePluginData();
			this.plugin.service.refreshUi();
		} catch (error) {
			new Notice(`Could not save settings: ${messageOf(error)}`);
		}
	}

	private async testConnection(): Promise<void> {
		try {
			new Notice(await this.plugin.service.testConnection());
			this.update();
		} catch (error) {
			new Notice(messageOf(error));
		}
	}

	getSettingDefinitions(): SettingDefinitionItem[] {
		const models = optionsFor(
			Object.keys(this.plugin.state.noteTypes),
			this.plugin.settings.defaultModel,
		);
		const decks = optionsFor(
			Object.keys(this.plugin.state.decks),
			this.plugin.settings.defaultDeck,
		);

		return [
			{
				type: 'group',
				heading: 'Connection',
				items: [
					{
						name: 'Endpoint',
						desc: 'The API v1 endpoint exposed by the Anki add-on.',
						control: {
							type: 'text',
							key: 'endpoint',
							placeholder: DEFAULT_SETTINGS.endpoint,
							validate: (value: string) => {
								try {
									new URL(value.trim());
									return undefined;
								} catch {
									return 'Enter a valid URL.';
								}
							},
						},
					},
					{
						name: 'API key',
						desc: 'Optional. Leave blank when authentication is disabled.',
						render: (setting) => {
							setting.addText((text) => {
								text.inputEl.type = 'password';
								text
									.setValue(this.plugin.settings.apiKey)
									.onChange((value) => {
										void this.setControlValue('apiKey', value);
									});
							});
						},
					},
					{
						name: 'Test connection',
						desc: 'Verify the endpoint, API version, and collection access.',
						render: (setting) => {
							setting.addButton((button) =>
								button
									.setButtonText('Test connection')
									.onClick(() => void this.testConnection()),
							);
						},
					},
				],
			},
			{
				type: 'group',
				heading: 'Defaults',
				items: [
					{
						name: 'Default note type',
						desc: 'Used when a block does not set model.',
						control: {
							type: 'dropdown',
							key: 'defaultModel',
							options: models,
							defaultValue: DEFAULT_SETTINGS.defaultModel,
						},
					},
					{
						name: 'Default deck',
						desc: 'Used when a block does not set deck.',
						control: {
							type: 'dropdown',
							key: 'defaultDeck',
							options: decks,
							defaultValue: DEFAULT_SETTINGS.defaultDeck,
						},
					},
					{
						name: 'Default tags',
						desc: 'Comma-separated tags added to every synced card.',
						render: (setting) => {
							setting.addText((text) =>
								text
									.setValue(this.plugin.settings.defaultTags.join(', '))
									.onChange((value) => {
										void this.persistTags(value);
									}),
							);
						},
					},
					{
						name: 'Create missing decks',
						desc: 'Create a normal deck when a block references one that does not exist.',
						control: { type: 'toggle', key: 'createMissingDecks' },
					},
					{
						name: 'Allow duplicate notes',
						desc: 'When off, Anki rejects cards whose first field already exists.',
						control: { type: 'toggle', key: 'allowDuplicates' },
					},
				],
			},
			{
				type: 'group',
				heading: 'Sync',
				items: [
					{
						name: 'Concurrency',
						desc: 'Maximum parallel Anki updates (1–8).',
						control: {
							type: 'slider',
							key: 'concurrency',
							min: 1,
							max: 8,
							step: 1,
							defaultValue: DEFAULT_SETTINGS.concurrency,
						},
					},
					{
						name: 'Recreate notes deleted in Anki',
						desc: 'When an Anki note is missing, create it again from Obsidian.',
						control: { type: 'toggle', key: 'recreateMissing' },
					},
					{
						name: 'Debug logging',
						desc: 'Keep request envelopes in the developer console when debugging.',
						control: { type: 'toggle', key: 'debugLogging' },
					},
					{
						name: 'Reset card index',
						desc: 'Forget every UUID-to-Anki-note mapping. Settings are kept; the next sync creates new notes.',
						render: (setting) => {
							setting.addButton((button) =>
								button
									.setButtonText('Reset card index')
									.setDestructive()
									.onClick(() => {
										new ResetCardIndexModal(this.app, () =>
											this.plugin.service.resetCardIndex(),
										).open();
									}),
							);
						},
					},
				],
			},
			{
				type: 'group',
				heading: 'Appearance',
				items: [
					{
						name: 'Compact card previews',
						desc: 'Show each card as a single row that expands when opened.',
						control: { type: 'toggle', key: 'compactCards' },
					},
				],
			},
		];
	}
}
