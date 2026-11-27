import { AnkiConnectError, errorFromRpc } from './errors';
import type {
	AnkiDeck,
	AnkiNote,
	AnkiNoteType,
	AnkiOperation,
	AnkiTransport,
	ApiDescription,
	CollectionInfo,
	JsonRpcResponse,
	CardMoveItem,
	NoteCreationItem,
	NoteDeleteItem,
	NoteInput,
	OperationHandle,
	TransportResponse,
} from './types';
import { messageOf } from '../utils/errors';

export interface AnkiClientConfig {
	endpoint: string;
	apiKey: string | null;
	transport: AnkiTransport;
	timeoutMs?: number;
	sleep?: (milliseconds: number) => Promise<void>;
	timer?: (handler: () => void, milliseconds: number) => number;
	clearTimer?: (timerId: number) => void;
	debug?: boolean;
}

interface CallOptions {
	write?: boolean;
}

interface TransportError {
	message: string;
	type: string;
}

const ATTEMPTS = 3;

const TRANSPORT_ERRORS: Record<number, TransportError> = {
	401: {
		message: 'AnkiConnect rejected the API key',
		type: 'authenticationRequired',
	},
	403: {
		message: 'AnkiConnect rejected this origin',
		type: 'permissionDenied',
	},
	405: {
		message: 'AnkiConnect requires POST',
		type: 'invalidRequest',
	},
	413: {
		message: 'The request is too large for AnkiConnect',
		type: 'requestTooLarge',
	},
};

export class AnkiClient {
	private readonly endpoint: string;
	private readonly apiKey: string | null;
	private readonly transport: AnkiTransport;
	private readonly timeoutMs: number;
	private readonly sleep: (milliseconds: number) => Promise<void>;
	private readonly timer: (handler: () => void, milliseconds: number) => number;
	private readonly clearTimer: (timerId: number) => void;
	private readonly debug: boolean;
	private nextId = 1;
	private session: string | null = null;
	private description: ApiDescription | null = null;

	constructor(config: AnkiClientConfig) {
		this.endpoint = config.endpoint;
		this.apiKey = config.apiKey;
		this.transport = config.transport;
		this.timeoutMs = config.timeoutMs ?? 30_000;
		this.sleep =
			config.sleep ??
			((milliseconds) =>
				new Promise((resolve) => window.setTimeout(resolve, milliseconds)));
		this.timer =
			config.timer ??
			((handler, milliseconds) => window.setTimeout(handler, milliseconds));
		this.clearTimer =
			config.clearTimer ?? ((timerId) => window.clearTimeout(timerId));
		this.debug = config.debug ?? false;
	}

	get cachedSession(): string | null {
		return this.session;
	}

	private sessionParams(): Record<string, string> {
		return this.session === null ? {} : { session: this.session };
	}

	private withTimeout<T>(promise: Promise<T>): Promise<T> {
		let timerId: number | undefined;
		const timeout = new Promise<never>((_, reject) => {
			timerId = this.timer(() => {
				reject(new Error('AnkiConnect request timed out'));
			}, this.timeoutMs);
		});
		return Promise.race([promise, timeout]).finally(() => {
			if (timerId !== undefined) this.clearTimer(timerId);
		});
	}

	private async send(body: string): Promise<TransportResponse> {
		return this.transport.send({
			url: this.endpoint,
			body,
			headers: {
				'Content-Type': 'application/json',
				...(this.apiKey === null
					? {}
					: { Authorization: `Bearer ${this.apiKey}` }),
			},
		});
	}

	private async request<T>(
		method: string,
		params: Record<string, unknown>,
		options: CallOptions,
	): Promise<T> {
		const id = this.nextId;
		this.nextId += 1;
		const body = JSON.stringify({
			jsonrpc: '2.0',
			id,
			method,
			params,
		});
		if (this.debug) {
			console.debug('[obsidian-to-anki] request', { id, method, params });
		}

		let response: TransportResponse;
		try {
			response = await this.withTimeout(this.send(body));
		} catch (error) {
			if (this.debug) {
				console.debug('[obsidian-to-anki] transport error', {
					method,
					message: messageOf(error),
				});
			}
			throw new AnkiConnectError(messageOf(error), {
				type: options.write ? 'unknownOutcome' : 'connection',
				retryable: options.write !== true,
			});
		}

		if (this.debug) {
			console.debug('[obsidian-to-anki] response', {
				id,
				method,
				status: response.status,
			});
		}
		if (response.status !== 200) {
			throw this.transportError(response.status);
		}

		let reply: JsonRpcResponse<T>;
		try {
			reply = JSON.parse(response.body) as JsonRpcResponse<T>;
		} catch {
			throw new AnkiConnectError('AnkiConnect returned invalid JSON', {
				type: 'invalidResponse',
			});
		}

		if (reply.id !== id) {
			throw new AnkiConnectError('AnkiConnect returned an unexpected ID', {
				type: 'invalidResponse',
			});
		}

		if (reply.error) throw errorFromRpc(reply.error);
		if (reply.result === undefined) {
			throw new AnkiConnectError('AnkiConnect returned no result', {
				type: 'invalidResponse',
			});
		}
		return reply.result;
	}

	private transportError(status: number): AnkiConnectError {
		const known = TRANSPORT_ERRORS[status];
		return new AnkiConnectError(
			known?.message ?? `AnkiConnect returned HTTP ${status}`,
			{ type: known?.type ?? 'httpError' },
		);
	}

	async call<T>(
		method: string,
		params: Record<string, unknown> = {},
		options: CallOptions = {},
	): Promise<T> {
		let attempt = 0;
		let refreshed = false;

		for (;;) {
			try {
				return await this.request<T>(method, params, options);
			} catch (error) {
				const ankiError =
					error instanceof AnkiConnectError
						? error
						: new AnkiConnectError(messageOf(error));

				if (ankiError.type === 'unknownOutcome') throw ankiError;

				if (ankiError.type === 'staleSession' && !refreshed) {
					refreshed = true;
					await this.refreshSession();
					continue;
				}

				if (ankiError.retryable && attempt < ATTEMPTS - 1) {
					attempt += 1;
					await this.sleep(250 * 2 ** attempt);
					continue;
				}
				throw ankiError;
			}
		}
	}

	async describe(): Promise<ApiDescription> {
		const description = await this.call<ApiDescription>('api.describe');
		if (description.apiMajor !== 1) {
			throw new AnkiConnectError(
				`AnkiConnect API v1 required (server reports ${description.apiMajor})`,
				{ type: 'unsupportedCapability' },
			);
		}
		this.description = description;
		return description;
	}

	async connect(): Promise<CollectionInfo> {
		await this.describe();
		return this.refreshSession();
	}

	async refreshSession(): Promise<CollectionInfo> {
		const info = await this.call<CollectionInfo>('collection.get');
		this.session = info.session;
		return info;
	}

	async listDecks(): Promise<AnkiDeck[]> {
		return this.call<AnkiDeck[]>('decks.list', this.sessionParams());
	}

	async createDeck(name: string): Promise<AnkiDeck> {
		return this.call<AnkiDeck>(
			'decks.create',
			{ name, ...this.sessionParams() },
			{ write: true },
		);
	}

	async listNoteTypes(): Promise<Array<{ id: string; name: string }>> {
		return this.call<Array<{ id: string; name: string }>>(
			'noteTypes.list',
			this.sessionParams(),
		);
	}

	async getNoteType(name: string): Promise<AnkiNoteType> {
		return this.call<AnkiNoteType>(
			'noteTypes.get',
			{ noteType: { name }, ...this.sessionParams() },
		);
	}

	async createNotes(notes: NoteInput[]): Promise<NoteCreationItem[]> {
		const prepared = notes.map((note) => ({
			...note,
			duplicates: note.duplicates ?? { allow: true },
		}));
		const result = await this.call<{ items: NoteCreationItem[] }>(
			'notes.createMany',
			{
				notes: prepared,
				atomic: false,
				...this.sessionParams(),
			},
			{ write: true },
		);
		return result.items;
	}

	async updateNote(
		id: string,
		patch: { fields?: Record<string, string>; tags?: string[] },
	): Promise<AnkiNote> {
		return this.call<AnkiNote>(
			'notes.update',
			{ id, patch, ...this.sessionParams() },
			{ write: true },
		);
	}

	async getNote(id: string): Promise<AnkiNote> {
		return this.call<AnkiNote>('notes.get', {
			id,
			...this.sessionParams(),
		});
	}

	async moveCards(ids: string[], deck: string): Promise<CardMoveItem[]> {
		const result = await this.call<{ items: CardMoveItem[] }>(
			'cards.move',
			{
				ids,
				deck: { name: deck },
				...this.sessionParams(),
			},
			{ write: true },
		);
		return result.items;
	}

	async deleteNotes(ids: string[]): Promise<NoteDeleteItem[]> {
		const result = await this.call<{ items: NoteDeleteItem[] }>(
			'notes.delete',
			{ ids, ...this.sessionParams() },
			{ write: true },
		);
		return result.items;
	}

	async openBrowser(query: string): Promise<OperationHandle> {
		return this.call<OperationHandle>('browser.open', { query });
	}

	async getOperation(operationId: string): Promise<AnkiOperation> {
		return this.call<AnkiOperation>('operations.get', { operationId });
	}

	async cancelOperation(
		operationId: string,
	): Promise<{ requested: boolean }> {
		return this.call<{ requested: boolean }>('operations.cancel', {
			operationId,
		});
	}

	async waitForOperation(
		operationId: string,
		timeoutMs = 300_000,
	): Promise<unknown> {
		const deadline = Date.now() + timeoutMs;
		let delay = 250;
		for (;;) {
			const operation = await this.getOperation(operationId);
			if (operation.state === 'succeeded') return operation.result;
			if (operation.state === 'failed' || operation.state === 'cancelled') {
				throw operation.error
					? errorFromRpc(operation.error)
					: new AnkiConnectError(
							`Operation ${operation.state}`,
							{ type: 'operationFailed' },
						);
			}
			if (Date.now() >= deadline) {
				throw new AnkiConnectError(
					'Operation is still pending; retain the handle',
					{ type: 'timeout', retryable: true },
				);
			}
			await this.sleep(delay);
			delay = Math.min(delay * 1.5, 2_000);
		}
	}

	get lastDescription(): ApiDescription | null {
		return this.description;
	}
}
