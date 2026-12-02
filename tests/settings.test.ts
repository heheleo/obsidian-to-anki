import { describe, expect, test } from 'bun:test';
import {
	DEFAULT_SETTINGS,
	normalizeSettings,
	parseTagInput,
} from '../src/settings';

describe('normalizeSettings', () => {
	test('settings defaults and clamping', () => {
		expect(normalizeSettings({})).toEqual(DEFAULT_SETTINGS);
		expect(normalizeSettings({ concurrency: 99 }).concurrency).toBe(8);
		expect(normalizeSettings({ concurrency: 0 }).concurrency).toBe(1);
		expect(normalizeSettings({ endpoint: '' }).endpoint).toBe(
			DEFAULT_SETTINGS.endpoint,
		);
	});

	test('normalizes compactCards safely', () => {
		expect(normalizeSettings({ compactCards: true }).compactCards).toBe(true);
		expect(normalizeSettings({}).compactCards).toBe(false);
		expect(normalizeSettings({ compactCards: 'yes' }).compactCards).toBe(false);
		expect(normalizeSettings({ compactCards: 1 }).compactCards).toBe(false);
	});

	test('falls back to defaults for non-object data', () => {
		for (const raw of [null, undefined, [], 'nope', 42]) {
			expect(normalizeSettings(raw)).toEqual(DEFAULT_SETTINGS);
		}
	});

	test('normalizes a full settings object', () => {
		expect(
			normalizeSettings({
				endpoint: '  http://127.0.0.1:8765/api/v1  ',
				apiKey: 'secret',
				defaultDeck: ' Languages ',
				defaultModel: ' Cloze ',
				defaultTags: [' jp ', '', 7, 'verbs'],
				createMissingDecks: false,
				allowDuplicates: false,
				concurrency: 3.9,
				recreateMissing: false,
				debugLogging: true,
				configRevision: 7.9,
			}),
		).toEqual({
			endpoint: 'http://127.0.0.1:8765/api/v1',
			apiKey: 'secret',
			defaultDeck: 'Languages',
			defaultModel: 'Cloze',
			defaultTags: ['jp', 'verbs'],
			createMissingDecks: false,
			allowDuplicates: false,
			concurrency: 3,
			recreateMissing: false,
			debugLogging: true,
			configRevision: 7,
			compactCards: false,
		});
	});

	test('rejects non-scalar and invalid values', () => {
		const settings = normalizeSettings({
			endpoint: 1,
			apiKey: 2,
			defaultDeck: '   ',
			defaultModel: null,
			defaultTags: 'jp,verbs',
			createMissingDecks: 'yes',
			allowDuplicates: 1,
			concurrency: Number.NaN,
			recreateMissing: 'no',
			debugLogging: 'yes',
			compactCards: 'yes',
			configRevision: -4,
		});

		expect(settings).toEqual({
			...DEFAULT_SETTINGS,
			apiKey: '',
		});
		expect(normalizeSettings({ concurrency: Number.POSITIVE_INFINITY })).toEqual(
			DEFAULT_SETTINGS,
		);
	});
});

describe('parseTagInput', () => {
	test('splits, trims, and drops empty tags', () => {
		expect(parseTagInput(' jp, verbs ,, ')).toEqual(['jp', 'verbs']);
		expect(parseTagInput('')).toEqual([]);
	});
});
