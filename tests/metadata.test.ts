import { describe, expect, test } from 'bun:test';
import { refreshMetadata } from '../src/anki/metadata';
import type { AnkiNoteType } from '../src/anki/types';
import { createEmptyState } from '../src/sync/state';

function noteType(overrides: Partial<AnkiNoteType>): AnkiNoteType {
	return {
		id: '1',
		name: 'Cloze',
		kind: 'cloze',
		fields: [{ name: 'Text' }],
		templates: [],
		css: '',
		sortField: 'Text',
		latexHeader: '',
		latexFooter: '',
		latexSvg: false,
		modifiedAt: '',
		...overrides,
	};
}

function client(noteTypes: AnkiNoteType[]) {
	return {
		listNoteTypes: async () =>
			noteTypes.map((type) => ({ id: type.id, name: type.name })),
		getNoteType: async (name: string) => {
			const found = noteTypes.find((type) => type.name === name);
			if (!found) throw new Error(`missing ${name}`);
			return found;
		},
		listDecks: async () => [
			{ id: '1', name: 'Default', kind: 'normal' as const, presetId: null },
		],
	} as never;
}

test('caches note types and derives the cloze field', async () => {
	const state = createEmptyState();
	await refreshMetadata(
		client([
			noteType({
				fields: [{ name: 'Text' }, { name: 'Back Extra' }],
				templates: [
					{
						name: 'Card 1',
						question: '{{cloze:Text}}',
						answer: '{{cloze:Text}}',
					},
				],
			}),
		]),
		state,
	);
	expect(state.noteTypes.Cloze?.clozeField).toBe('Text');
	expect(state.decks.Default?.name).toBe('Default');
});

describe('cloze field fallbacks', () => {
	test('prefers a field referenced by a template', async () => {
		const state = createEmptyState();
		await refreshMetadata(
			client([
				noteType({
					fields: [{ name: 'Extra' }, { name: 'Answer' }],
					templates: [
						{ name: 'Card 1', question: '{{cloze:Answer}}', answer: '' },
					],
				}),
			]),
			state,
		);
		expect(state.noteTypes.Cloze?.clozeField).toBe('Answer');
	});

	test('falls back to a Text field', async () => {
		const state = createEmptyState();
		await refreshMetadata(
			client([
				noteType({
					fields: [{ name: 'Extra' }, { name: 'Text' }],
					templates: [{ name: 'Card 1', question: '{{Front}}', answer: '' }],
				}),
			]),
			state,
		);
		expect(state.noteTypes.Cloze?.clozeField).toBe('Text');
	});

	test('falls back to the first field', async () => {
		const state = createEmptyState();
		await refreshMetadata(
			client([
				noteType({
					fields: [{ name: 'Prompt' }],
					templates: [{ name: 'Card 1', question: '{{Prompt}}', answer: '' }],
				}),
			]),
			state,
		);
		expect(state.noteTypes.Cloze?.clozeField).toBe('Prompt');
	});

	test('normal note types have no cloze field', async () => {
		const state = createEmptyState();
		await refreshMetadata(
			client([
				noteType({
					name: 'Basic',
					kind: 'normal',
					fields: [{ name: 'Front' }, { name: 'Back' }],
				}),
			]),
			state,
		);
		expect(state.noteTypes.Basic?.clozeField).toBeNull();
	});
});
