import {
	MarkdownView,
	Notice,
	parseYaml,
	requestUrl,
	TFile,
	type App,
} from 'obsidian';
import { writable } from 'svelte/store';
import { AnkiClient, type AnkiClientConfig } from '../anki/client';
import { refreshMetadata } from '../anki/metadata';
import type { AnkiTransport } from '../anki/types';
import {
	parseNoteFile,
	type ParseContext,
	type ParsedFile,
} from '../parser/parse-note';
import { createSourceProvider, type SourceProvider } from '../obsidian/source';
import type { PluginSettings } from '../settings';
import { createSyncAnki } from '../sync/anki-adapter';
import { executePlan, type SyncResult } from '../sync/engine';
import type { SyncProgress } from '../sync/progress';
import { matchVault } from '../sync/matcher';
import { planSync } from '../sync/plan';
import { retryableFilePaths } from '../sync/retry';
import { clearCardIndex } from '../sync/state';
import { resolveCard } from '../sync/resolution';
import type { ResolvedCard } from '../sync/resolution';
import type {
	CardStatus,
	ErrorKind,
	FileEntry,
	ParsedCard,
	PersistedState,
} from '../types';
import { updateBlockFields } from '../parser/block-edit';
import { messageOf } from '../utils/errors';
import { CardRenderer } from './card-renderer';
import { CardEditorModal } from './card-editor-modal';
import { writeBlockBody } from './block-writer';
import { openOrphanCleanup } from './orphan-cleanup';
import { planMissingCardIds } from '../sync/uuid-insert';
import { writeCardIds } from './uuid-writer';

const METADATA_MAX_AGE_MS = 5 * 60 * 1000;

export interface SyncServiceHost {
	app: App;
	settings: PluginSettings;
	state: PersistedState;
	savePluginData(): Promise<void>;
}

function createTransport(): AnkiTransport {
	return {
		async send(request) {
			const response = await requestUrl({
				url: request.url,
				method: 'POST',
				headers: request.headers,
				body: request.body,
				throw: false,
			});
			return { status: response.status, body: response.text };
		},
	};
}

export class SyncService {
	private readonly host: SyncServiceHost;
	private client: AnkiClient;
	private readonly source: SourceProvider;
	private readonly renderer: CardRenderer;
	readonly progress = writable<SyncProgress | null>(null);
	private listeners = new Set<() => void>();
	private syncing = false;
	private lastResult: SyncResult | null = null;
	lastDurationMs = 0;

	constructor(host: SyncServiceHost) {
		this.host = host;
		this.client = this.createClient();
		this.renderer = new CardRenderer(host.app);
		this.source = createSourceProvider({
			getActive: () => {
				const view = this.host.app.workspace.getActiveViewOfType(MarkdownView);
				if (!view?.file) return null;
				return { path: view.file.path, text: view.editor.getValue() };
			},
			readDisk: async (path) => {
				const file = this.host.app.vault.getAbstractFileByPath(path);
				if (!(file instanceof TFile)) return '';
				return this.host.app.vault.cachedRead(file);
			},
		});
	}

	private createClient(): AnkiClient {
		const config: AnkiClientConfig = {
			endpoint: this.host.settings.endpoint,
			apiKey: this.host.settings.apiKey.trim() || null,
			transport: createTransport(),
			debug: this.host.settings.debugLogging,
		};
		return new AnkiClient(config);
	}

	/** Recreate the client after connection settings change. */
	refreshClient(): void {
		this.client = this.createClient();
	}

	subscribe(listener: () => void): () => void {
		this.listeners.add(listener);
		return () => this.listeners.delete(listener);
	}

	private emit(): void {
		for (const listener of this.listeners) listener();
	}

	/** Re-render mounted cards after a settings or state change. */
	refreshUi(): void {
		this.emit();
	}

	private settings(): PluginSettings {
		return this.host.settings;
	}

	private state(): PersistedState {
		return this.host.state;
	}

	parseContextFor(path: string): ParseContext {
		const settings = this.settings();
		const noteTypes = new Map(
			Object.values(this.state().noteTypes).map((noteType) => [
				noteType.name,
				{
					name: noteType.name,
					kind: noteType.kind,
					fields: [...noteType.fields],
					clozeField: noteType.clozeField,
				},
			]),
		);
		return {
			sourcePath: path,
			defaults: {
				deck: settings.defaultDeck,
				model: settings.defaultModel,
				tags: [...settings.defaultTags],
			},
			noteTypes,
			parseYaml,
		};
	}

	renderMarkdown(
		element: HTMLElement,
		markdown: string,
		sourcePath: string,
	): Promise<void> {
		return this.renderer.render(element, markdown, sourcePath);
	}

	private hasMetadata(): boolean {
		return Object.keys(this.state().noteTypes).length > 0;
	}

	private async ensureMetadata(): Promise<void> {
		await this.client.connect();
		const updatedAt = this.state().metadataUpdatedAt;
		if (updatedAt === null || Date.now() - updatedAt > METADATA_MAX_AGE_MS) {
			await refreshMetadata(this.client, this.state());
			await this.host.savePluginData();
		}
	}

	private editorFor(path: string): MarkdownView | null {
		for (const leaf of this.host.app.workspace.getLeavesOfType('markdown')) {
			const view = leaf.view;
			if (view instanceof MarkdownView && view.file?.path === path) {
				return view;
			}
		}
		return null;
	}

	private isFileUnchanged(file: TFile, retryable: Set<string>): boolean {
		const previous = this.state().files[file.path];
		if (!previous) return false;
		return (
			previous.mtime === file.stat.mtime &&
			previous.size === file.stat.size &&
			this.state().configRevision === this.settings().configRevision &&
			!retryable.has(file.path)
		);
	}

	private async parsePath(
		file: TFile,
		fresh = false,
	): Promise<ParsedFile> {
		const open = this.editorFor(file.path);
		const text = open
			? open.editor.getValue()
			: fresh
				? await this.host.app.vault.read(file)
				: await this.source.read(file.path);
		return parseNoteFile(text, this.parseContextFor(file.path));
	}

	private async ensureMissingIds(
		file: TFile,
		parsed: ParsedFile,
	): Promise<{ parsed: ParsedFile; added: number }> {
		if (!parsed.fullyValid) return { parsed, added: 0 };
		const missing = parsed.cards.filter((card) => card.sourceId === null);
		if (missing.length === 0) return { parsed, added: 0 };

		const insertions = planMissingCardIds(missing, () => crypto.randomUUID());
		await writeCardIds(this.host.app, file, insertions);
		return {
			parsed: await this.parsePath(file, true),
			added: insertions.length,
		};
	}

	private async attachAnkiFields(cards: ParsedCard[]): Promise<void> {
		for (const card of cards) {
			const entries = await Promise.all(
				card.fieldNames.map(async (field) => {
					const html = await this.renderer.toHtml(
						card.fields[field] ?? '',
						card.file,
					);
					return [field, html] as const;
				}),
			);
			card.ankiFields = Object.fromEntries(entries);
		}
	}

	private statusOf(cardId: string | null): CardStatus {
		if (!cardId) return 'new';
		const entry = this.state().cards[cardId];
		if (!entry) return 'new';
		if (
			entry.status === 'error' ||
			entry.status === 'needsReview' ||
			entry.status === 'orphaned'
		) {
			return entry.status;
		}
		if (entry.noteId !== null && entry.hash !== entry.syncedHash) {
			return 'modified';
		}
		return entry.status;
	}

	async resolveAt(path: string, lineStart: number): Promise<ResolvedCard> {
		if (!this.hasMetadata()) {
			return { card: null, cardId: null };
		}
		const file = this.host.app.vault.getAbstractFileByPath(path);
		if (!(file instanceof TFile)) {
			return { card: null, cardId: null };
		}
		const parsed = await this.parsePath(file);
		return resolveCard({
			file: path,
			lineStart,
			cards: parsed.cards,
			state: this.state(),
		});
	}

	async cardStateAt(
		path: string,
		lineStart: number,
	): Promise<
		ResolvedCard & {
			status: CardStatus | 'unvalidated';
			lastSyncedAt: number | null;
			noteId: string | null;
			error: string | null;
			errorKind: ErrorKind | null;
		}
	> {
		if (!this.hasMetadata()) {
			return {
				card: null,
				cardId: null,
				status: 'unvalidated',
				lastSyncedAt: null,
				noteId: null,
				error: null,
				errorKind: null,
			};
		}
		const resolved = await this.resolveAt(path, lineStart);
		const entry = resolved.cardId
			? this.state().cards[resolved.cardId]
			: undefined;
		return {
			...resolved,
			status: this.statusOf(resolved.cardId),
			lastSyncedAt: entry?.lastSyncedAt ?? null,
			noteId: entry?.noteId ?? null,
			error: entry?.error ?? null,
			errorKind: entry?.errorKind ?? null,
		};
	}

	async snapshotAt(
		path: string,
		lineStart: number,
	): Promise<{
		status: CardStatus | 'unvalidated';
		lastSyncedAt: number | null;
		noteId: string | null;
		error: string | null;
		errorKind: ErrorKind | null;
	}> {
		if (!this.hasMetadata()) {
			return {
				status: 'unvalidated',
				lastSyncedAt: null,
				noteId: null,
				error: null,
				errorKind: null,
			};
		}
		const resolved = await this.resolveAt(path, lineStart);
		const entry = resolved.cardId
			? this.state().cards[resolved.cardId]
			: undefined;
		return {
			status: this.statusOf(resolved.cardId),
			lastSyncedAt: entry?.lastSyncedAt ?? null,
			noteId: entry?.noteId ?? null,
			error: entry?.error ?? null,
			errorKind: entry?.errorKind ?? null,
		};
	}

	async statusFor(
		path: string,
		lineStart: number,
	): Promise<CardStatus | 'unvalidated'> {
		if (!this.hasMetadata()) return 'unvalidated';
		const resolved = await this.resolveAt(path, lineStart);
		return this.statusOf(resolved.cardId);
	}

	async openCardEditor(path: string, lineStart: number): Promise<void> {
		const file = this.host.app.vault.getAbstractFileByPath(path);
		if (!(file instanceof TFile)) throw new Error(`File not found: ${path}`);
		const parsed = await this.parsePath(file);
		const card = parsed.cards.find(
			(candidate) => candidate.lineStart === lineStart,
		);
		if (!card) throw new Error('Card not found at this position');
		new CardEditorModal(this.host.app, {
			kind: card.kind,
			clozeField: card.clozeField,
			fieldNames: card.fieldNames,
			values: card.sourceFields,
			model: card.model,
			deck: card.deck,
			file: path,
			preview: (element, markdown) =>
				this.renderMarkdown(element, markdown, path),
			save: async (values) => {
				const body = updateBlockFields(card.sourceBody, values);
				await writeBlockBody(
					this.host.app,
					file,
					card.lineStart,
					card.lineEnd,
					body,
					card.sourceBody,
				);
				this.emit();
			},
		}).open();
	}

	async openCardById(cardId: string): Promise<void> {
		const entry = this.state().cards[cardId];
		if (!entry) {
			new Notice('Card is no longer in the vault');
			return;
		}
		const file = this.host.app.vault.getAbstractFileByPath(entry.file);
		if (!(file instanceof TFile)) {
			new Notice('Card is no longer in the vault');
			return;
		}
		const parsed = await this.parsePath(file);
		const card = parsed.cards.find(
			(candidate) => candidate.sourceId === cardId,
		);
		if (!card) {
			new Notice('Card is no longer in the vault');
			return;
		}
		await this.openCardEditor(entry.file, card.lineStart);
	}

	async syncVault(): Promise<SyncResult> {
		const files = this.host.app.vault.getMarkdownFiles();
		return this.syncFiles(files);
	}

	async syncCurrentNote(): Promise<SyncResult> {
		const file = this.host.app.workspace.getActiveFile();
		if (!(file instanceof TFile) || file.extension !== 'md') {
			throw new Error('Open a Markdown note first');
		}
		return this.syncFiles([file]);
	}

	async syncFile(path: string): Promise<SyncResult> {
		const file = this.host.app.vault.getAbstractFileByPath(path);
		if (!(file instanceof TFile)) throw new Error(`File not found: ${path}`);
		return this.syncFiles([file]);
	}

	async retryFailed(): Promise<SyncResult> {
		const paths = retryableFilePaths(this.state().cards);
		if (paths.size === 0) throw new Error('No failed cards to retry');
		const files = this.host.app.vault
			.getMarkdownFiles()
			.filter((file) => paths.has(file.path));
		if (files.length === 0) {
			throw new Error('Failed cards are no longer in the vault');
		}
		return this.syncFiles(files);
	}

	async retryCards(cardIds: string[]): Promise<SyncResult> {
		const paths = new Set<string>();
		for (const cardId of cardIds) {
			const entry = this.state().cards[cardId];
			if (
				!entry ||
				entry.status !== 'error' ||
				entry.errorKind === 'modelChange'
			) {
				continue;
			}
			paths.add(entry.file);
		}
		if (paths.size === 0) throw new Error('No failed cards to retry');
		const files = this.host.app.vault
			.getMarkdownFiles()
			.filter((file) => paths.has(file.path));
		if (files.length === 0) {
			throw new Error('Failed cards are no longer in the vault');
		}
		return this.syncFiles(files);
	}

	private async syncFiles(files: TFile[]): Promise<SyncResult> {
		if (this.syncing) throw new Error('A sync is already running');
		this.syncing = true;
		const started = Date.now();
		this.progress.set({
			phase: 'preparing',
			done: 0,
			total: null,
			current: null,
		});
		const parseIssues: Array<{ file: string; line: number; message: string }> = [];
		try {
			await this.ensureMetadata();
			const allFiles = this.host.app.vault.getMarkdownFiles();
			const currentPaths = allFiles.map((file) => file.path);
			const currentPathSet = new Set(currentPaths);
			const retryablePaths = retryableFilePaths(this.state().cards);
			const changed: Array<{
				file: string;
				cards: ParsedCard[];
				fullyValid: boolean;
			}> = [];

			for (const file of files) {
				if (
					!this.editorFor(file.path) &&
					this.isFileUnchanged(file, retryablePaths)
				) {
					continue;
				}
				const parsed = await this.parsePath(file);
				parseIssues.push(...parsed.issues);
				let prepared = parsed;
				if (parsed.fullyValid && parsed.cards.some((card) => card.sourceId === null)) {
					try {
						const result = await this.ensureMissingIds(file, parsed);
						prepared = result.parsed;
						parseIssues.push(...prepared.issues);
					} catch (error) {
						parseIssues.push({
							file: file.path,
							line: 1,
							message: `Could not write card IDs: ${messageOf(error)}`,
						});
						prepared = { ...parsed, fullyValid: false };
					}
				}
				changed.push({
					file: file.path,
					cards: prepared.cards,
					fullyValid: prepared.fullyValid,
				});
			}

			const match = matchVault({
				files: changed,
				state: this.state(),
				currentPaths,
			});

			const partialPaths = new Set(
				changed.filter((entry) => !entry.fullyValid).map((entry) => entry.file),
			);
			const fileUpdates = new Map<
				string,
				{ mtime: number; size: number; nextFile: FileEntry }
			>();
			for (const file of files) {
				if (partialPaths.has(file.path)) continue;
				const result = match.files[file.path];
				if (!result) continue;
				fileUpdates.set(file.path, {
					mtime: file.stat.mtime,
					size: file.stat.size,
					nextFile: result.nextFile,
				});
			}
			const missingPaths = Object.keys(this.state().files).filter(
				(path) => !currentPathSet.has(path),
			);

			for (const [file, result] of Object.entries(match.files)) {
				for (const assignment of result.assignments) {
					const entry = this.state().cards[assignment.cardId];
					if (!entry) continue;
					entry.file = file;
					entry.hash = assignment.card.hash;
					entry.tags = [...assignment.card.tags];
					entry.preview = assignment.card.preview;
					if (entry.status === 'orphaned') entry.status = 'synced';
				}
			}

			const assignments = Object.values(match.files).flatMap(
				(result) => result.assignments,
			);
			const newCards = Object.values(match.files).flatMap(
				(result) => result.newCards,
			);
			const plan = planSync({
				assignments,
				newCards,
				cardsById: this.state().cards,
				orphanedIds: match.orphanedIds,
				ambiguous: match.ambiguous,
			});

			const cardsToWrite = [
				...plan.creates.map((create) => create.card),
				...plan.updates.map((update) => update.card),
			];
			if (cardsToWrite.length > 0) {
				await this.attachAnkiFields(cardsToWrite);
			}

			const result = await executePlan(plan, {
				client: createSyncAnki(this.client, this.settings()),
				state: this.state(),
				save: () => this.host.savePluginData(),
				now: () => Date.now(),
				concurrency: this.settings().concurrency,
				recreateMissing: this.settings().recreateMissing,
				onProgress: (progress) => this.progress.set(progress),
			});

			for (const issue of parseIssues) {
				result.errors.push({
					cardId: null,
					message: `${issue.file}:${issue.line} ${issue.message}`,
					kind: 'validation',
					file: issue.file,
					line: issue.line,
				});
			}

			for (const [path, update] of fileUpdates) {
				this.state().files[path] = {
					...update.nextFile,
					mtime: update.mtime,
					size: update.size,
				};
			}
			for (const path of missingPaths) delete this.state().files[path];

			this.state().configRevision = this.settings().configRevision;
			this.lastResult = result;
			this.lastDurationMs = Date.now() - started;
			await this.host.savePluginData();
			this.emit();
			return result;
		} finally {
			this.syncing = false;
			this.progress.set(null);
		}
	}

	async embedCardIds(): Promise<{
		added: number;
		failures: string[];
	}> {
		if (!this.hasMetadata()) {
			throw new Error('Connect to Anki once before embedding card IDs');
		}
		if (this.syncing) throw new Error('A sync is already running');
		this.syncing = true;
		let added = 0;
		const failures: string[] = [];
		try {
			for (const file of this.host.app.vault.getMarkdownFiles()) {
				const parsed = await this.parsePath(file);
				if (!parsed.fullyValid) {
					failures.push(`${file.path}: fix validation errors first`);
					continue;
				}
				try {
					const result = await this.ensureMissingIds(file, parsed);
					added += result.added;
				} catch (error) {
					failures.push(`${file.path}: ${messageOf(error)}`);
				}
			}
			this.emit();
			return { added, failures };
		} finally {
			this.syncing = false;
		}
	}

	async resetCardIndex(): Promise<void> {
		if (this.syncing) throw new Error('A sync is already running');
		this.syncing = true;
		const previousCards = this.state().cards;
		const previousFiles = this.state().files;
		const previousResult = this.lastResult;
		try {
			clearCardIndex(this.state());
			this.lastResult = null;
			this.lastDurationMs = 0;
			await this.host.savePluginData();
			this.emit();
		} catch (error) {
			this.state().cards = previousCards;
			this.state().files = previousFiles;
			this.lastResult = previousResult;
			throw error;
		} finally {
			this.syncing = false;
		}
	}

	async testConnection(): Promise<string> {
		await this.client.connect();
		await refreshMetadata(this.client, this.state());
		await this.host.savePluginData();
		this.emit();
		const description = this.client.lastDescription;
		return description
			? `AnkiConnect v${description.apiMajor}, Anki ${description.ankiVersion}`
			: 'Connected';
	}

	async retryNeedsReviewCard(cardId: string): Promise<SyncResult | undefined> {
		const entry = this.state().cards[cardId];
		if (!entry || entry.status !== 'needsReview') return undefined;
		entry.status = 'error';
		entry.errorKind = null;
		entry.error = null;
		await this.host.savePluginData();
		return this.syncFile(entry.file);
	}

	async openInAnki(cardId: string): Promise<void> {
		const entry = this.state().cards[cardId];
		if (!entry?.noteId) {
			new Notice('This card has not been synced to Anki yet');
			return;
		}
		await this.client.openBrowser(`nid:${entry.noteId}`);
	}

	cleanupOrphans(): void {
		openOrphanCleanup({
			app: this.host.app,
			state: this.state(),
			client: this.client,
			save: () => this.host.savePluginData(),
			changed: () => this.emit(),
		});
	}

	getLastReport(): { result: SyncResult; durationMs: number } | null {
		if (!this.lastResult) return null;
		return { result: this.lastResult, durationMs: this.lastDurationMs };
	}

}
