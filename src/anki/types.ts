export interface TransportRequest {
	url: string;
	body: string;
	headers: Record<string, string>;
}

export interface TransportResponse {
	status: number;
	body: string;
}

export interface AnkiTransport {
	send(request: TransportRequest): Promise<TransportResponse>;
}

export interface AnkiRpcError {
	code: number;
	message: string;
	data?: Record<string, unknown>;
}

export interface ApiDescription {
	apiMajor: number;
	ankiVersion: string;
	methods: unknown[];
	limits: Record<string, unknown>;
}

export interface CollectionInfo {
	profile: string;
	session: string;
	scheduler: 'sm2' | 'fsrs';
}

export interface AnkiDeck {
	id: string;
	name: string;
	kind: 'normal' | 'filtered';
	presetId: string | null;
}

export interface AnkiFieldConfig {
	name: string;
}

export interface AnkiTemplateConfig {
	name: string;
	question: string;
	answer: string;
}

export interface AnkiNoteType {
	id: string;
	name: string;
	kind: 'normal' | 'cloze';
	fields: AnkiFieldConfig[];
	templates: AnkiTemplateConfig[];
	css: string;
	sortField: string;
	latexHeader: string;
	latexFooter: string;
	latexSvg: boolean;
	modifiedAt: string;
}

export interface AnkiNote {
	id: string;
	noteType: { id: string; name: string };
	fields: Record<string, string>;
	tags: string[];
	cardIds: string[];
	modifiedAt: string;
}

export interface NoteInput {
	noteType: { name: string };
	deck: { name: string };
	fields: Record<string, string>;
	tags?: string[];
	duplicates?: {
		allow?: boolean;
		scope?: 'collection' | 'deck';
		deck?: { name: string };
		includeChildren?: boolean;
		acrossNoteTypes?: boolean;
	};
	rejectEmptyQuestions?: boolean;
}

export interface NoteCreated {
	noteId: string;
	cardIds: string[];
}

export interface CardMoveItem {
	index: number;
	result?: { changed: boolean };
	error?: AnkiRpcError;
}

export interface NoteDeleteItem {
	index: number;
	result?: { changed: boolean };
	error?: AnkiRpcError;
}

export interface NoteCreationItem {
	index: number;
	result?: NoteCreated;
	error?: AnkiRpcError;
}

export interface OperationHandle {
	operationId: string;
	method: string;
	session: string | null;
}

export interface AnkiOperation {
	operationId: string;
	method: string;
	state:
		| 'queued'
		| 'running'
		| 'waitingForUser'
		| 'succeeded'
		| 'failed'
		| 'cancelled';
	result?: unknown;
	error?: AnkiRpcError;
	[property: string]: unknown;
}

export interface JsonRpcResponse<T> {
	jsonrpc: '2.0';
	id: number | null;
	result?: T;
	error?: AnkiRpcError;
}
