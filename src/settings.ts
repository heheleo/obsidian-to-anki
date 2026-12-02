import { isRecord } from './utils/guards';

export interface PluginSettings {
	endpoint: string;
	apiKey: string;
	defaultDeck: string;
	defaultModel: string;
	defaultTags: string[];
	createMissingDecks: boolean;
	allowDuplicates: boolean;
	concurrency: number;
	recreateMissing: boolean;
	debugLogging: boolean;
	compactCards: boolean;
	configRevision: number;
}

export const DEFAULT_SETTINGS: PluginSettings = {
	endpoint: 'http://127.0.0.1:8765/api/v1',
	apiKey: '',
	defaultDeck: 'Default',
	defaultModel: 'Basic',
	defaultTags: [],
	createMissingDecks: true,
	allowDuplicates: true,
	concurrency: 4,
	recreateMissing: true,
	debugLogging: false,
	compactCards: false,
	configRevision: 0,
};

function nonEmptyString(value: unknown, fallback: string): string {
	return typeof value === 'string' && value.trim().length > 0
		? value.trim()
		: fallback;
}

function booleanOr(value: unknown, fallback: boolean): boolean {
	return typeof value === 'boolean' ? value : fallback;
}

function coerceTags(value: unknown): string[] {
	if (!Array.isArray(value)) return [...DEFAULT_SETTINGS.defaultTags];
	return value
		.filter((tag): tag is string => typeof tag === 'string')
		.map((tag) => tag.trim())
		.filter((tag) => tag.length > 0);
}

/** Parses the comma-separated tag field in the settings tab. */
export function parseTagInput(value: string): string[] {
	return value
		.split(',')
		.map((tag) => tag.trim())
		.filter((tag) => tag.length > 0);
}

export function normalizeSettings(raw: unknown): PluginSettings {
	if (!isRecord(raw)) return { ...DEFAULT_SETTINGS };

	const concurrencyValue =
		typeof raw.concurrency === 'number' && Number.isFinite(raw.concurrency)
			? Math.trunc(raw.concurrency)
			: DEFAULT_SETTINGS.concurrency;
	const configRevision =
		typeof raw.configRevision === 'number' &&
		Number.isFinite(raw.configRevision) &&
		raw.configRevision >= 0
			? Math.trunc(raw.configRevision)
			: 0;

	return {
		endpoint: nonEmptyString(raw.endpoint, DEFAULT_SETTINGS.endpoint),
		apiKey: typeof raw.apiKey === 'string' ? raw.apiKey : '',
		defaultDeck: nonEmptyString(raw.defaultDeck, DEFAULT_SETTINGS.defaultDeck),
		defaultModel: nonEmptyString(
			raw.defaultModel,
			DEFAULT_SETTINGS.defaultModel,
		),
		defaultTags: coerceTags(raw.defaultTags),
		createMissingDecks: booleanOr(
			raw.createMissingDecks,
			DEFAULT_SETTINGS.createMissingDecks,
		),
		allowDuplicates: booleanOr(
			raw.allowDuplicates,
			DEFAULT_SETTINGS.allowDuplicates,
		),
		concurrency: Math.min(8, Math.max(1, concurrencyValue)),
		recreateMissing: booleanOr(
			raw.recreateMissing,
			DEFAULT_SETTINGS.recreateMissing,
		),
		debugLogging: booleanOr(
			raw.debugLogging,
			DEFAULT_SETTINGS.debugLogging,
		),
		compactCards: booleanOr(
			raw.compactCards,
			DEFAULT_SETTINGS.compactCards,
		),
		configRevision,
	};
}
