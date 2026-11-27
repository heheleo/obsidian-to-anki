import type { AnkiRpcError } from './types';

export interface AnkiConnectErrorOptions {
	code?: number | null;
	type?: string | null;
	retryable?: boolean;
}

export class AnkiConnectError extends Error {
	readonly code: number | null;
	readonly type: string | null;
	readonly retryable: boolean;

	constructor(message: string, options: AnkiConnectErrorOptions = {}) {
		super(message);
		this.name = 'AnkiConnectError';
		this.code = options.code ?? null;
		this.type = options.type ?? null;
		this.retryable = options.retryable ?? false;
	}
}

export function errorFromRpc(error: AnkiRpcError): AnkiConnectError {
	const rawType = error.data?.['type'];
	const type = typeof rawType === 'string' ? rawType : null;
	const retryable =
		error.data?.['retryable'] === true ||
		type === 'busy' ||
		type === 'staleSession';
	return new AnkiConnectError(error.message, {
		code: error.code,
		type,
		retryable,
	});
}
