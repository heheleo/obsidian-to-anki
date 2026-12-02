import { Notice } from 'obsidian';
import { AnkiConnectError } from '../anki/errors';
import type ObsidianToAnkiPlugin from '../main';
import type { SyncResult } from '../sync/engine';
import { messageOf } from '../utils/errors';
import {
	SyncFailureModal,
	SyncReportModal,
	type SyncReportActions,
} from './report-modal';
import { SyncProgressModal } from './sync-progress-modal';

const CONNECTION_ERROR_PATTERN =
	/connection|timeout|timed out|econnrefused|fetch|network|unreachable/i;

function isConnectionError(error: unknown): boolean {
	if (error instanceof AnkiConnectError && error.type === 'connection') {
		return true;
	}
	return CONNECTION_ERROR_PATTERN.test(messageOf(error));
}

async function testConnection(plugin: ObsidianToAnkiPlugin): Promise<void> {
	try {
		new Notice(await plugin.service.testConnection());
	} catch (error) {
		new Notice(`Connection failed: ${messageOf(error)}`);
	}
}

function openReport(
	plugin: ObsidianToAnkiPlugin,
	result: SyncResult,
	durationMs: number,
): void {
	let report: SyncReportModal | null = null;
	const closeReport = (): void => report?.close();
	const actions: SyncReportActions = {
		retry: (ids) => {
			closeReport();
			void runSync(
				plugin,
				() => plugin.service.retryCards(ids),
				'Retrying failed cards',
			);
		},
		retryCard: (cardId) => {
			closeReport();
			void runSync(
				plugin,
				() => plugin.service.retryNeedsReviewCard(cardId),
				'Retrying card',
			);
		},
		editCard: (cardId) => {
			closeReport();
			void plugin.service.openCardById(cardId).catch((error: unknown) => {
				new Notice(`Could not open card: ${messageOf(error)}`);
			});
		},
		openInAnki: (cardId) => {
			void plugin.service.openInAnki(cardId).catch((error: unknown) => {
				new Notice(`Could not open Anki: ${messageOf(error)}`);
			});
		},
		openNote: (path) => {
			closeReport();
			void plugin.app.workspace.openLinkText(path, '', false);
		},
		testConnection: () => {
			void testConnection(plugin);
		},
	};
	report = new SyncReportModal(plugin.app, {
		result,
		lookup: (cardId) => plugin.state.cards[cardId],
		durationMs,
		actions,
	});
	report.open();
}

async function runSync(
	plugin: ObsidianToAnkiPlugin,
	action: () => Promise<SyncResult | undefined>,
	title: string,
): Promise<void> {
	const progress = new SyncProgressModal(
		plugin.app,
		plugin.service.progress,
		title,
	);
	progress.open();
	let result: SyncResult | undefined;
	try {
		result = await action();
	} catch (error) {
		progress.close();
		new SyncFailureModal(plugin.app, {
			title: 'Sync failed',
			message: messageOf(error),
			endpoint: plugin.settings.endpoint,
			offline: isConnectionError(error),
			onTestConnection: () => {
				void testConnection(plugin);
			},
		}).open();
		return;
	}
	progress.close();
	if (!result) {
		new Notice('This card no longer needs a retry');
		return;
	}
	const stored = plugin.service.getLastReport();
	if (stored) {
		openReport(plugin, stored.result, stored.durationMs);
	} else {
		openReport(plugin, result, 0);
	}
}

export function registerCommands(plugin: ObsidianToAnkiPlugin): void {
	plugin.addCommand({
		id: 'sync-current-note',
		name: 'Sync current note',
		callback: () =>
			runSync(
				plugin,
				() => plugin.service.syncCurrentNote(),
				'Syncing current note',
			),
	});

	plugin.addCommand({
		id: 'sync-vault',
		name: 'Sync vault',
		callback: () =>
			runSync(plugin, () => plugin.service.syncVault(), 'Syncing vault'),
	});

	plugin.addCommand({
		id: 'retry-failed-cards',
		name: 'Retry failed cards',
		callback: () =>
			runSync(
				plugin,
				() => plugin.service.retryFailed(),
				'Retrying failed cards',
			),
	});

	plugin.addCommand({
		id: 'test-connection',
		name: 'Test Anki connection',
		callback: () => testConnection(plugin),
	});

	plugin.addCommand({
		id: 'embed-card-ids',
		name: 'Embed card identifiers',
		callback: async () => {
			try {
				const result = await plugin.service.embedCardIds();
				const summary =
					result.added === 0
						? 'No missing card identifiers'
						: `Embedded ${result.added} card identifier${result.added === 1 ? '' : 's'}`;
				new Notice(
					result.failures.length === 0
						? summary
						: `${summary}; ${result.failures.length} file(s) failed. ${result.failures[0]}`,
				);
			} catch (error) {
				new Notice(`Could not embed card identifiers: ${messageOf(error)}`);
			}
		},
	});

	plugin.addCommand({
		id: 'cleanup-orphans',
		name: 'Clean up orphaned Anki notes',
		callback: () => plugin.service.cleanupOrphans(),
	});

	plugin.addCommand({
		id: 'show-sync-report',
		name: 'Show last sync report',
		callback: () => {
			const stored = plugin.service.getLastReport();
			if (!stored) {
				new Notice('No sync has run yet');
				return;
			}
			openReport(plugin, stored.result, stored.durationMs);
		},
	});

	plugin.addRibbonIcon('refresh-cw', 'Sync vault', () => {
		void runSync(plugin, () => plugin.service.syncVault(), 'Syncing vault');
	});
}
