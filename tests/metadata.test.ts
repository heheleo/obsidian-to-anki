import { expect, test } from 'bun:test';
import { refreshMetadata } from '../src/anki/metadata';
import { createEmptyState } from '../src/sync/state';

test('caches note types and derives the cloze field', async () => {
	const state = createEmptyState();
	const client = {
		listNoteTypes: async () => [{ id: '1', name: 'Cloze' }],
		getNoteType: async () => ({
			id: '1',
			name: 'Cloze',
			kind: 'cloze',
			fields: [{ name: 'Text' }, { name: 'Back Extra' }],
			templates: [
				{
					name: 'Card 1',
					question: '{{cloze:Text}}',
					answer: '{{cloze:Text}}',
				},
			],
			css: '',
			sortField: 'Text',
			latexHeader: '',
			latexFooter: '',
			latexSvg: false,
			modifiedAt: '',
		}),
		listDecks: async () => [
			{ id: '1', name: 'Default', kind: 'normal', presetId: null },
		],
	} as never;
	await refreshMetadata(client, state);
	expect(state.noteTypes.Cloze?.clozeField).toBe('Text');
	expect(state.decks.Default?.name).toBe('Default');
});
