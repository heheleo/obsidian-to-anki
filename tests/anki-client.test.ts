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
