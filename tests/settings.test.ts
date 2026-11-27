import { expect, test } from 'bun:test';
import { DEFAULT_SETTINGS, normalizeSettings } from '../src/settings';

test('settings defaults and clamping', () => {
	expect(normalizeSettings({})).toEqual(DEFAULT_SETTINGS);
	expect(normalizeSettings({ concurrency: 99 }).concurrency).toBe(8);
	expect(normalizeSettings({ endpoint: '' }).endpoint).toBe(DEFAULT_SETTINGS.endpoint);
});
