import { expect, test } from 'bun:test';
import { AnkiClient, type AnkiClientConfig } from '../src/anki/client';
import { AnkiConnectError } from '../src/anki/errors';
import type { AnkiTransport, TransportRequest } from '../src/anki/types';

const makeClient = (
	config: Omit<AnkiClientConfig, 'timer' | 'clearTimer'>,
): AnkiClient =>
	new AnkiClient({
		...config,
		timer: (handler, milliseconds) => setTimeout(handler, milliseconds),
		clearTimer: (timerId) => clearTimeout(timerId),
	});

function fakeTransport(
	replies: unknown[],
): AnkiTransport & { requests: TransportRequest[] } {
	const requests: TransportRequest[] = [];
	return {
		requests,
		async send(request) {
			requests.push(request);
			const reply = replies.shift();
			return { status: 200, body: JSON.stringify(reply) };
		},
	};
}

test('sends a JSON-RPC 2.0 envelope with named params', async () => {
	const transport = fakeTransport([
		{
			jsonrpc: '2.0',
			id: 1,
			result: { apiMajor: 1, ankiVersion: '25.1', methods: [], limits: {} },
		},
	]);
	const client = makeClient({
		endpoint: 'http://127.0.0.1:8765/api/v1',
		apiKey: 'secret',
		transport,
	});
	await client.describe();
	const body = JSON.parse(transport.requests[0]!.body);
	expect(body).toMatchObject({
		jsonrpc: '2.0',
		id: 1,
		method: 'api.describe',
		params: {},
	});
	expect(transport.requests[0]!.headers.Authorization).toBe('Bearer secret');
});

test('debug logging writes envelopes to the console', async () => {
	const transport = fakeTransport([
		{
			jsonrpc: '2.0',
			id: 1,
			result: { apiMajor: 1, ankiVersion: '25.1', methods: [], limits: {} },
		},
	]);
	const client = makeClient({
		endpoint: 'http://x/api/v1',
		apiKey: null,
		transport,
		debug: true,
	});
	const messages: unknown[][] = [];
	const original = console.debug;
	console.debug = (...args: unknown[]) => {
		messages.push(args);
	};
	try {
		await client.describe();
	} finally {
		console.debug = original;
	}
	expect(messages.length).toBeGreaterThan(0);
});

test('rejects a non-v1 API major', async () => {
	const transport = fakeTransport([
		{
			jsonrpc: '2.0',
			id: 1,
			result: { apiMajor: 2, ankiVersion: 'x', methods: [], limits: {} },
		},
	]);
	const client = makeClient({
		endpoint: 'http://x/api/v1',
		apiKey: null,
		transport,
	});
	await expect(client.describe()).rejects.toThrow('API v1');
});

test('maps structured JSON-RPC errors', async () => {
	const transport = fakeTransport([
		{
			jsonrpc: '2.0',
			id: 1,
			error: {
				code: 1003,
				message: 'Close the editor',
				data: { type: 'editorConflict', retryable: false },
			},
		},
	]);
	const client = makeClient({
		endpoint: 'http://x/api/v1',
		apiKey: null,
		transport,
	});
	const error = await client
		.updateNote('1', { fields: { Front: 'x' } })
		.catch((caught: unknown) => caught);
	expect(error).toBeInstanceOf(AnkiConnectError);
	expect((error as AnkiConnectError).type).toBe('editorConflict');
	expect((error as AnkiConnectError).code).toBe(1003);
});

test('retries a stale session once', async () => {
	const transport = fakeTransport([
		{
			jsonrpc: '2.0',
			id: 1,
			result: { apiMajor: 1, ankiVersion: '25.1', methods: [], limits: {} },
		},
		{
			jsonrpc: '2.0',
			id: 2,
			result: { profile: 'User 1', session: 'session-1', scheduler: 'sm2' },
		},
		{
			jsonrpc: '2.0',
			id: 3,
			error: {
				code: 1005,
				message: 'Stale',
				data: { type: 'staleSession' },
			},
		},
		{
			jsonrpc: '2.0',
			id: 4,
			result: { profile: 'User 1', session: 'session-2', scheduler: 'sm2' },
		},
		{
			jsonrpc: '2.0',
			id: 5,
			result: [{ id: '1', name: 'Default', kind: 'normal', presetId: null }],
		},
	]);
	const client = makeClient({
		endpoint: 'http://x/api/v1',
		apiKey: null,
		transport,
		sleep: async () => {},
	});
	await client.connect();
	expect(await client.listDecks()).toEqual([
		{ id: '1', name: 'Default', kind: 'normal', presetId: null },
	]);
});

test('a write timeout becomes unknownOutcome', async () => {
	const transport: AnkiTransport = {
		send: () => new Promise(() => {}),
	};
	const client = makeClient({
		endpoint: 'http://x/api/v1',
		apiKey: null,
		transport,
		timeoutMs: 5,
	});
	const error = await client
		.createNotes([])
		.catch((caught: unknown) => caught);
	expect(error).toBeInstanceOf(AnkiConnectError);
	expect((error as AnkiConnectError).type).toBe('unknownOutcome');
});

test('polls operations', async () => {
	const transport = fakeTransport([
		{
			jsonrpc: '2.0',
			id: 1,
			result: { operationId: 'op', state: 'running' },
		},
		{
			jsonrpc: '2.0',
			id: 2,
			result: { operationId: 'op', state: 'succeeded', result: { ok: true } },
		},
	]);
	const client = makeClient({
		endpoint: 'http://x/api/v1',
		apiKey: null,
		transport,
		sleep: async () => {},
	});
	expect(await client.waitForOperation('op', 100)).toEqual({ ok: true });
});

test('createNotes sends notes.createMany with duplicates allowed', async () => {
	const transport = fakeTransport([
		{ jsonrpc: '2.0', id: 1, result: { items: [] } },
	]);
	const client = makeClient({
		endpoint: 'http://x/api/v1',
		apiKey: null,
		transport,
	});
	await client.createNotes([
		{
			noteType: { name: 'Basic' },
			deck: { name: 'Default' },
			fields: { Front: 'a', Back: 'b' },
			tags: [],
		},
	]);
	const body = JSON.parse(transport.requests[0]!.body);
	expect(body.method).toBe('notes.createMany');
	expect(body.params.atomic).toBe(false);
	expect(body.params.notes[0].duplicates).toEqual({ allow: true });
});

function scriptedTransport(
	respond: (method: string, params: Record<string, unknown>) => unknown,
): AnkiTransport & {
	requests: Array<{
		method: string;
		params: Record<string, unknown>;
		headers: Record<string, string>;
	}>;
} {
	const requests: Array<{
		method: string;
		params: Record<string, unknown>;
		headers: Record<string, string>;
	}> = [];
	return {
		requests,
		async send(request) {
			const body = JSON.parse(request.body) as {
				id: number;
				method: string;
				params: Record<string, unknown>;
			};
			requests.push({
				method: body.method,
				params: body.params,
				headers: request.headers,
			});
			return {
				status: 200,
				body: JSON.stringify({
					jsonrpc: '2.0',
					id: body.id,
					result: respond(body.method, body.params),
				}),
			};
		},
	};
}

const ankiNote = {
	id: 'note-1',
	noteType: { id: '1', name: 'Basic' },
	fields: { Front: 'a', Back: 'b' },
	tags: [],
	cardIds: ['card-1'],
	modifiedAt: '',
};

test('defaults the timer, sleep, and logging helpers', () => {
	const client = new AnkiClient({
		endpoint: 'http://x/api/v1',
		apiKey: null,
		transport: { send: async () => ({ status: 200, body: '{}' }) },
	});
	expect(client.cachedSession).toBeNull();
	expect(client.lastDescription).toBeNull();
});

test('maps every known HTTP status to an error type', async () => {
	const cases: Array<[number, string]> = [
		[401, 'authenticationRequired'],
		[403, 'permissionDenied'],
		[405, 'invalidRequest'],
		[413, 'requestTooLarge'],
		[500, 'httpError'],
	];
	for (const [status, type] of cases) {
		const client = makeClient({
			endpoint: 'http://x/api/v1',
			apiKey: null,
			transport: {
				send: async () => ({ status, body: '' }),
			},
		});
		const error = await client
			.listDecks()
			.catch((caught: unknown) => caught);
		expect((error as AnkiConnectError).type).toBe(type);
	}
});

test('rejects invalid JSON, mismatched IDs, and missing results', async () => {
	const invalidJson = makeClient({
		endpoint: 'http://x/api/v1',
		apiKey: null,
		transport: { send: async () => ({ status: 200, body: '{' }) },
	});
	expect(
		((await invalidJson.listDecks().catch((error: unknown) => error)) as AnkiConnectError).type,
	).toBe('invalidResponse');

	const mismatched = makeClient({
		endpoint: 'http://x/api/v1',
		apiKey: null,
		transport: fakeTransport([{ jsonrpc: '2.0', id: 99, result: [] }]),
	});
	expect(
		((await mismatched.listDecks().catch((error: unknown) => error)) as AnkiConnectError).message,
	).toContain('unexpected ID');

	const missing = makeClient({
		endpoint: 'http://x/api/v1',
		apiKey: null,
		transport: fakeTransport([{ jsonrpc: '2.0', id: 1 }]),
	});
	expect(
		((await missing.listDecks().catch((error: unknown) => error)) as AnkiConnectError).message,
	).toContain('no result');
});

test('keeps the API key out of headers when it is absent', async () => {
	const transport = fakeTransport([{ jsonrpc: '2.0', id: 1, result: [] }]);
	const client = makeClient({
		endpoint: 'http://x/api/v1',
		apiKey: null,
		transport,
	});
	await client.listDecks();
	expect(transport.requests[0]!.headers.Authorization).toBeUndefined();
});

test('truncates a failed request to an AnkiConnectError', async () => {
	const client = makeClient({
		endpoint: 'http://x/api/v1',
		apiKey: null,
		transport: fakeTransport([]),
	});
	const params: Record<string, unknown> = {};
	params.self = params;
	const error = await client
		.call('custom.method', params)
		.catch((caught: unknown) => caught);
	expect(error).toBeInstanceOf(AnkiConnectError);
	expect((error as AnkiConnectError).type).toBeNull();
});

test('retries retryable failures three times with backoff', async () => {
	let requests = 0;
	const sleeps: number[] = [];
	const transport: AnkiTransport = {
		async send() {
			requests += 1;
			return {
				status: 200,
				body: JSON.stringify({
					jsonrpc: '2.0',
					id: requests,
					error: { code: 1000, message: 'busy', data: { type: 'busy' } },
				}),
			};
		},
	};
	const client = makeClient({
		endpoint: 'http://x/api/v1',
		apiKey: null,
		transport,
		sleep: async (milliseconds) => {
			sleeps.push(milliseconds);
		},
	});
	const error = await client.listDecks().catch((caught: unknown) => caught);
	expect((error as AnkiConnectError).type).toBe('busy');
	expect(requests).toBe(3);
	expect(sleeps).toEqual([500, 1000]);
});

test('refreshes a stale session only once per call', async () => {
	let requests = 0;
	const transport: AnkiTransport = {
		async send() {
			requests += 1;
			const reply =
				requests === 2
					? {
							jsonrpc: '2.0',
							id: requests,
							result: { profile: 'User 1', session: 's2', scheduler: 'sm2' },
						}
					: {
							jsonrpc: '2.0',
							id: requests,
							error: { code: 1, message: 'stale', data: { type: 'staleSession' } },
						};
			return { status: 200, body: JSON.stringify(reply) };
		},
	};
	const client = makeClient({
		endpoint: 'http://x/api/v1',
		apiKey: null,
		transport,
		sleep: async () => {},
	});
	const error = await client.listDecks().catch((caught: unknown) => caught);
	expect((error as AnkiConnectError).type).toBe('staleSession');
	expect(requests).toBe(5);
});

test('logs transport failures without exposing a write as retryable', async () => {
	const messages: unknown[][] = [];
	const original = console.debug;
	console.debug = (...args: unknown[]) => {
		messages.push(args);
	};
	try {
		const client = makeClient({
			endpoint: 'http://x/api/v1',
			apiKey: null,
			debug: true,
			transport: {
				send: async () => {
					throw new Error('offline');
				},
			},
		});
		const error = await client.createNotes([]).catch((caught: unknown) => caught);
		expect((error as AnkiConnectError).type).toBe('unknownOutcome');
	} finally {
		console.debug = original;
	}
	expect(
		messages.some((args) => args[0] === '[obsidian-to-anki] transport error'),
	).toBe(true);
});

test('caches the session and API description after connecting', async () => {
	const transport = scriptedTransport((method) =>
		method === 'api.describe'
			? { apiMajor: 1, ankiVersion: '25.1', methods: [], limits: {} }
			: { profile: 'User 1', session: 'session-9', scheduler: 'sm2' },
	);
	const client = makeClient({
		endpoint: 'http://x/api/v1',
		apiKey: null,
		transport,
	});
	await client.connect();
	expect(client.cachedSession).toBe('session-9');
	expect(client.lastDescription?.ankiVersion).toBe('25.1');
});

test('delegates every public API method with the session', async () => {
	const transport = scriptedTransport((method) => {
		switch (method) {
			case 'collection.get':
				return { profile: 'User 1', session: 's1', scheduler: 'sm2' };
			case 'decks.list':
				return [{ id: '1', name: 'Default', kind: 'normal', presetId: null }];
			case 'decks.create':
				return { id: '2', name: 'Languages', kind: 'normal', presetId: null };
			case 'noteTypes.list':
				return [{ id: '1', name: 'Basic' }];
			case 'noteTypes.get':
				return {
					id: '1',
					name: 'Basic',
					kind: 'normal',
					fields: [{ name: 'Front' }, { name: 'Back' }],
					templates: [],
					css: '',
					sortField: 'Front',
					latexHeader: '',
					latexFooter: '',
					latexSvg: false,
					modifiedAt: '',
				};
			case 'notes.createMany':
				return { items: [{ index: 0, result: { noteId: 'n1', cardIds: ['c1'] } }] };
			case 'notes.update':
			case 'notes.get':
				return ankiNote;
			case 'cards.move':
			case 'notes.delete':
				return { items: [{ index: 0, result: { changed: true } }] };
			case 'browser.open':
				return { operationId: 'op', method: 'browser.open', session: 's1' };
			case 'operations.get':
				return { operationId: 'op', method: 'browser.open', state: 'succeeded', result: true };
			case 'operations.cancel':
				return { requested: true };
			default:
				throw new Error(`unexpected method ${method}`);
		}
	});
	const client = makeClient({
		endpoint: 'http://x/api/v1',
		apiKey: 'key',
		transport,
	});

	await client.refreshSession();
	expect(await client.listDecks()).toHaveLength(1);
	expect(await client.createDeck('Languages')).toMatchObject({ name: 'Languages' });
	expect(await client.listNoteTypes()).toEqual([{ id: '1', name: 'Basic' }]);
	expect((await client.getNoteType('Basic')).name).toBe('Basic');
	expect(await client.createNotes([])).toEqual([
		{ index: 0, result: { noteId: 'n1', cardIds: ['c1'] } },
	]);
	expect((await client.updateNote('note-1', { tags: [] })).id).toBe('note-1');
	expect((await client.getNote('note-1')).id).toBe('note-1');
	expect(await client.moveCards(['card-1'], 'Languages')).toHaveLength(1);
	expect(await client.deleteNotes(['note-1'])).toHaveLength(1);
	expect(await client.openBrowser('deck:Default')).toMatchObject({ operationId: 'op' });
	expect(await client.getOperation('op')).toMatchObject({ state: 'succeeded' });
	expect(await client.cancelOperation('op')).toEqual({ requested: true });

	const withSession = transport.requests.find(
		(request) => request.method === 'decks.create',
	);
	expect(withSession?.params.session).toBe('s1');
	expect(withSession?.headers.Authorization).toBe('Bearer key');
});

test('reports a failed operation with its RPC error', async () => {
	const client = makeClient({
		endpoint: 'http://x/api/v1',
		apiKey: null,
		transport: scriptedTransport(() => ({
			operationId: 'op',
			method: 'browser.open',
			state: 'failed',
			error: { code: 1002, message: 'boom', data: { type: 'conflict' } },
		})),
	});
	const error = await client.waitForOperation('op').catch((caught: unknown) => caught);
	expect((error as AnkiConnectError).type).toBe('conflict');
});

test('reports a failed or cancelled operation without an RPC error', async () => {
	for (const state of ['failed', 'cancelled']) {
		const client = makeClient({
			endpoint: 'http://x/api/v1',
			apiKey: null,
			transport: scriptedTransport(() => ({
				operationId: 'op',
				method: 'browser.open',
				state,
			})),
		});
		const error = await client
			.waitForOperation('op')
			.catch((caught: unknown) => caught);
		expect((error as AnkiConnectError).type).toBe('operationFailed');
	}
});

test('times out an operation that never settles', async () => {
	const client = makeClient({
		endpoint: 'http://x/api/v1',
		apiKey: null,
		transport: scriptedTransport(() => ({
			operationId: 'op',
			method: 'browser.open',
			state: 'running',
		})),
	});
	const error = await client
		.waitForOperation('op', 0)
		.catch((caught: unknown) => caught);
	expect(error).toBeInstanceOf(AnkiConnectError);
	expect((error as AnkiConnectError).type).toBe('timeout');
	expect((error as AnkiConnectError).retryable).toBe(true);
});

test('backs off while polling a running operation', async () => {
	const states = ['running', 'running', 'running', 'succeeded'];
	const sleeps: number[] = [];
	const client = makeClient({
		endpoint: 'http://x/api/v1',
		apiKey: null,
		transport: scriptedTransport(() => ({
			operationId: 'op',
			method: 'browser.open',
			state: states.shift() ?? 'succeeded',
			result: { ok: true },
		})),
		sleep: async (milliseconds) => {
			sleeps.push(milliseconds);
		},
	});
	expect(await client.waitForOperation('op')).toEqual({ ok: true });
	expect(sleeps).toEqual([250, 375, 562.5]);
});

test('defaults to the window scheduler for timeouts and backoff', async () => {
	const originalWindow = (globalThis as { window?: unknown }).window;
	const delays: number[] = [];
	const fakeWindow = {
		setTimeout: (handler: () => void, milliseconds: number) => {
			delays.push(milliseconds);
			if (milliseconds < 10_000) handler();
			return delays.length;
		},
		clearTimeout: () => {},
	};
	(globalThis as { window?: unknown }).window = fakeWindow;
	try {
		let requests = 0;
		const transport: AnkiTransport = {
			async send() {
				requests += 1;
				return {
					status: 200,
					body: JSON.stringify({
						jsonrpc: '2.0',
						id: requests,
						error: { code: 1, message: 'busy', data: { type: 'busy' } },
					}),
				};
			},
		};
		const client = new AnkiClient({
			endpoint: 'http://x/api/v1',
			apiKey: null,
			transport,
		});
		const error = await client
			.listDecks()
			.catch((caught: unknown) => caught);
		expect((error as AnkiConnectError).type).toBe('busy');
		expect(requests).toBe(3);
		expect(delays).toContain(500);
		expect(delays).toContain(30_000);
	} finally {
		(globalThis as { window?: unknown }).window = originalWindow;
	}
});
