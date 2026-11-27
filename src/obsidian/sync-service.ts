import {
	Component,
	MarkdownRenderer,
	MarkdownView,
	Notice,
	parseYaml,
	requestUrl,
	TFile,
	type App,
} from 'obsidian';
import { AnkiClient, type AnkiClientConfig } from '../anki/client';
import { refreshMetadata } from '../anki/metadata';
import type { AnkiTransport } from '../anki/types';
import { parseNoteFile, type ParseContext } from '../parser/parse-note';
import { createSourceProvider, type SourceProvider } from '../obsidian/source';
import type { PluginSettings } from '../settings';
import { executePlan, createSyncAnki, type SyncResult } from '../sync/engine';
import { matchVault } from '../sync/matcher';
import { planSync } from '../sync/plan';
import { resolveCard } from '../sync/resolution';
import type { ResolvedCard } from '../sync/resolution';
import type {
	CardStatus,
	ParsedCard,
	PersistedState,
} from '../types';
import { OrphanCleanupModal, SyncReportModal } from './report-modal';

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
	private listeners = new Set<() => void>();
	private syncing = false;
	private lastResult: SyncResult | null = null;

	constructor(host: SyncServiceHost) {
		this.host = host;
		this.client = this.createClient();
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

	async renderMarkdown(
		element: HTMLElement,
		markdown: string,
		sourcePath: string,
	): Promise<void> {
		element.empty();
		if (markdown.trim().length === 0) return;
		const component = new Component();
		component.load();
		try {
			await MarkdownRenderer.render(
				this.host.app,
				markdown,
				element,
				sourcePath,
				component,
			);
		} finally {
			component.unload();
		}
	}

	private async markdownToHtml(
		markdown: string,
		sourcePath: string,
	): Promise<string> {
		if (markdown.trim().length === 0) return '';
		const container = document.createElement('div');
		const component = new Component();
		component.load();
		try {
			await MarkdownRenderer.render(
				this.host.app,
				markdown,
				container,
				sourcePath,
				component,
			);
			return container.innerHTML;
		} finally {
			component.unload();
		}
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

	private activeFilePath(): string | null {
		return this.host.app.workspace.getActiveFile()?.path ?? null;
	}

	private isFileUnchanged(file: TFile): boolean {
		const previous = this.state().files[file.path];
		if (!previous) return false;
		return (
			previous.partial !== true &&
			previous.mtime === file.stat.mtime &&
			previous.size === file.stat.size &&
			this.state().configRevision === this.settings().configRevision &&
			!this.hasRetryableError(file.path)
		);
	}

	private hasRetryableError(path: string): boolean {
		return Object.values(this.state().cards).some(
			(card) =>
				card.file === path &&
				card.status === 'error' &&
				card.errorKind !== 'modelChange',
		);
	}

	private async parsePath(file: TFile): Promise<{
		cards: ParsedCard[];
		fullyValid: boolean;
		issues: Array<{ line: number; message: string }>;
	}> {
		const text = await this.source.read(file.path);
		const parsed = await parseNoteFile(
			text,
			this.parseContextFor(file.path),
		);
		for (const card of parsed.cards) {
			const ankiFields: Record<string, string> = {};
			for (const field of card.fieldNames) {
				ankiFields[field] = await this.markdownToHtml(
					card.fields[field] ?? '',
					file.path,
				);
			}
			card.ankiFields = ankiFields;
		}
		return {
			cards: parsed.cards,
			fullyValid: parsed.fullyValid,
			issues: parsed.issues.map((issue) => ({
				line: issue.line,
				message: issue.message,
			})),
		};
	}

	async resolveAt(path: string, lineStart: number): Promise<ResolvedCard> {
		if (!this.hasMetadata()) {
			return { card: null, cardId: null, confidence: 'none' };
		}
		const file = this.host.app.vault.getAbstractFileByPath(path);
		if (!(file instanceof TFile)) {
			return { card: null, cardId: null, confidence: 'none' };
		}
		const parsed = await this.parsePath(file);
		return resolveCard({
			file: path,
			lineStart,
			cards: parsed.cards,
			state: this.state(),
			generateId: () => crypto.randomUUID(),
		});
	}

	async statusFor(
		path: string,
		lineStart: number,
	): Promise<CardStatus | 'unvalidated'> {
		if (!this.hasMetadata()) return 'unvalidated';
		const resolved = await this.resolveAt(path, lineStart);
		if (!resolved.cardId) return 'new';
		const entry = this.state().cards[resolved.cardId];
		if (!entry) return 'new';
		if (entry.noteId !== null && entry.hash !== entry.syncedHash) {
			return 'modified';
		}
		return entry.status;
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

	async syncFile(path: string, _lineStart?: number): Promise<SyncResult> {
		const file = this.host.app.vault.getAbstractFileByPath(path);
		if (!(file instanceof TFile)) throw new Error(`File not found: ${path}`);
		return this.syncFiles([file]);
	}

	private async syncFiles(files: TFile[]): Promise<SyncResult> {
		if (this.syncing) throw new Error('A sync is already running');
		this.syncing = true;
		const parseIssues: Array<{ file: string; line: number; message: string }> = [];
		try {
			await this.ensureMetadata();
			const allFiles = this.host.app.vault.getMarkdownFiles();
			const currentPaths = allFiles.map((file) => file.path);
			const changed: Array<{
				file: string;
				cards: ParsedCard[];
				fullyValid: boolean;
			}> = [];

			for (const file of files) {
				const active = this.activeFilePath() === file.path;
				if (!active && this.isFileUnchanged(file)) continue;
				const parsed = await this.parsePath(file);
				for (const issue of parsed.issues) {
					parseIssues.push({ file: file.path, ...issue });
				}
				changed.push({
					file: file.path,
					cards: parsed.cards,
					fullyValid: parsed.fullyValid,
				});
			}

			const match = matchVault({
				files: changed,
				state: this.state(),
				currentPaths,
				generateId: () => crypto.randomUUID(),
			});

			const partialPaths = new Set(
				changed.filter((entry) => !entry.fullyValid).map((entry) => entry.file),
			);
			const fileUpdates = new Map<
				string,
				{ mtime: number; size: number; nextFile: (typeof match.files)[string]['nextFile'] }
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
				(path) => !currentPaths.includes(path),
			);

			for (const [file, result] of Object.entries(match.files)) {
				for (const assignment of result.assignments) {
					const entry = this.state().cards[assignment.cardId];
					if (!entry) continue;
					entry.file = file;
					entry.hash = assignment.card.hash;
					entry.tags = [...assignment.card.tags];
					entry.preview = assignment.card.preview;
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

			let result: SyncResult;
			if (plan.creates.length === 0 && plan.updates.length === 0) {
				result = emptyResult();
				result.skipped = plan.skipped;
				result.needsReview = plan.needsReview.length;
				result.orphaned = plan.orphanedIds.length;
				for (const cardId of plan.orphanedIds) {
					const entry = this.state().cards[cardId];
					if (entry) entry.status = 'orphaned';
				}
			} else {
				result = await executePlan(plan, {
					client: createSyncAnki(this.client, this.settings()),
					state: this.state(),
					save: () => this.host.savePluginData(),
					now: () => Date.now(),
					concurrency: this.settings().concurrency,
					progress: () => {},
					recreateMissing: this.settings().recreateMissing,
				});
			}

			for (const issue of parseIssues) {
				result.errors.push({
					cardId: null,
					message: `${issue.file}:${issue.line} ${issue.message}`,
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
			await this.host.savePluginData();
			this.emit();
			return result;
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

	async retryNeedsReviewCard(cardId: string): Promise<void> {
		const entry = this.state().cards[cardId];
		if (!entry || entry.status !== 'needsReview') return;
		entry.status = 'error';
		entry.errorKind = null;
		entry.error = null;
		await this.host.savePluginData();
		await this.syncFile(entry.file);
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
		const entries = Object.values(this.state().cards).filter(
			(card) => card.status === 'orphaned' && card.noteId !== null,
		);
		if (entries.length === 0) {
			new Notice('No orphaned cards');
			return;
		}
		new OrphanCleanupModal(this.host.app, entries, async (selected) => {
			const noteIds = selected
				.map((entry) => entry.noteId)
				.filter((id): id is string => id !== null);
			await this.client.connect();
			const items = await this.client.deleteNotes(noteIds);
			let failed = 0;
			for (const [index, entry] of selected.entries()) {
				const item = items.find((candidate) => candidate.index === index);
				if (item && !item.error) {
					delete this.state().cards[entry.id];
				} else {
					failed += 1;
				}
			}
			await this.host.savePluginData();
			this.emit();
			if (failed > 0) {
				new Notice(`${failed} orphaned note(s) could not be deleted`);
			}
		}).open();
	}

	showLastReport(): void {
		if (!this.lastResult) {
			new Notice('No sync has run yet');
			return;
		}
		new SyncReportModal(
			this.host.app,
			this.lastResult,
			(cardId) => this.retryNeedsReviewCard(cardId),
		).open();
	}

	getLastResult(): SyncResult | null {
		return this.lastResult;
	}
}

function emptyResult(): SyncResult {
	return {
		created: 0,
		updated: 0,
		skipped: 0,
		failed: 0,
		needsReview: 0,
		needsReviewIds: [],
		orphaned: 0,
		ambiguous: [],
		errors: [],
	};
}
