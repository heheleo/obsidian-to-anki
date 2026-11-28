import { describe, expect, test } from 'bun:test';
import { AnkiConnectError } from '../src/anki/errors';
import type { AnkiClient } from '../src/anki/client';
import { createSyncAnki } from '../src/sync/anki-adapter';
import { DEFAULT_SETTINGS } from '../src/settings';

interface FakeClient {
	cachedSession: string | null;
	connect(): Promise<void>;
	listDecks(): Promise<Array<{ id: string; name: string }>>;
	createDeck(name: string): Promise<void>;
	createNotes(notes: unknown[]): Promise<unknown[]>;
	updateNote(id: string, patch: unknown): Promise<unknown>;
	moveCards(ids: string[], deck: string): Promise<unknown[]>;
}

function fakeClient(overrides: Partial<FakeClient> = {}): FakeClient {
	return {
		cachedSession: 'session',
		connect: async () => {},
		listDecks: async () => [],
		createDeck: async () => {},
		createNotes: async (notes) => notes,
		updateNote: async () => ({ id: 'note' }),
		moveCards: async () => [],
		...overrides,
	};
}

const anki = (client: FakeClient) => createSyncAnki(client as unknown as AnkiClient, DEFAULT_SETTINGS);

describe('ensureSession', () => {
	test('connects only when there is no cached session', async () => {
		let connects = 0;
		await anki(
			fakeClient({
				cachedSession: null,
				connect: async () => {
					connects += 1;
				},
			}),
		).ensureSession();
		expect(connects).toBe(1);

		await anki(fakeClient()).ensureSession();
		expect(connects).toBe(1);
	});
});

describe('ensureDecks', () => {
	test('does nothing for an empty list', async () => {
		let calls = 0;
		await anki(
			fakeClient({
				listDecks: async () => {
					calls += 1;
					return [];
				},
			}),
		).ensureDecks([]);
		expect(calls).toBe(0);
	});

	test('creates only missing decks', async () => {
		const created: string[] = [];
		await anki(
			fakeClient({
				listDecks: async () => [{ id: '1', name: 'Default' }],
				createDeck: async (name) => {
					created.push(name);
				},
			}),
		).ensureDecks(['Default', 'Languages']);
		expect(created).toEqual(['Languages']);
	});

	test('rejects a missing deck when creation is disabled', async () => {
		const client = createSyncAnki(fakeClient() as unknown as AnkiClient, {
			...DEFAULT_SETTINGS,
			createMissingDecks: false,
		});
		const error = await client
			.ensureDecks(['Languages'])
			.catch((caught: unknown) => caught);
		expect(error).toBeInstanceOf(AnkiConnectError);
		expect((error as AnkiConnectError).type).toBe('notFound');
	});
});

describe('note operations', () => {
	test('createNotes applies the duplicate policy', async () => {
		let sent: Array<{ duplicates?: { allow?: boolean } }> = [];
		const client = createSyncAnki(
			fakeClient({
				createNotes: async (notes) => {
					sent = notes as typeof sent;
					return notes;
				},
			}) as unknown as AnkiClient,
			{ ...DEFAULT_SETTINGS, allowDuplicates: false },
		);
		await client.createNotes([
			{
				noteType: { name: 'Basic' },
				deck: { name: 'Default' },
				fields: { Front: 'a', Back: 'b' },
			},
		]);
		expect(sent[0]?.duplicates).toEqual({ allow: false });
	});

	test('updateNote and moveCards delegate to the client', async () => {
		const calls: unknown[] = [];
		const client = anki(
			fakeClient({
				updateNote: async (id, patch) => {
					calls.push(['update', id, patch]);
					return { id };
				},
				moveCards: async (ids, deck) => {
					calls.push(['move', ids, deck]);
					return [];
				},
			}),
		);
		await client.updateNote('note-1', { tags: ['jp'] });
		await client.moveCards(['card-1'], 'Languages');
		expect(calls).toEqual([
			['update', 'note-1', { tags: ['jp'] }],
			['move', ['card-1'], 'Languages'],
		]);
	});
});
