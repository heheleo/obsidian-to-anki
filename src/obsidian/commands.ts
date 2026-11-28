import { Notice } from 'obsidian';
import type ObsidianToAnkiPlugin from '../main';
import type { SyncResult } from '../sync/engine';
import { formatSyncReport } from '../sync/report';
import { messageOf } from '../utils/errors';

async function runSync(
	plugin: ObsidianToAnkiPlugin,
	action: () => Promise<SyncResult>,
): Promise<void> {
	try {
		const result = await action();
		new Notice(`Sync: ${formatSyncReport(result)}`);
		plugin.service.showLastReport();
	} catch (error) {
		new Notice(`Sync failed: ${messageOf(error)}`);
	}
}

export function registerCommands(plugin: ObsidianToAnkiPlugin): void {
	plugin.addCommand({
		id: 'sync-current-note',
		name: 'Sync current note',
		callback: () => runSync(plugin, () => plugin.service.syncCurrentNote()),
	});

	plugin.addCommand({
		id: 'sync-vault',
		name: 'Sync vault',
		callback: () => runSync(plugin, () => plugin.service.syncVault()),
	});

	plugin.addCommand({
		id: 'retry-failed-cards',
		name: 'Retry failed cards',
		callback: () => runSync(plugin, () => plugin.service.retryFailed()),
	});

	plugin.addCommand({
		id: 'test-connection',
		name: 'Test Anki connection',
		callback: async () => {
			try {
				new Notice(await plugin.service.testConnection());
			} catch (error) {
				new Notice(`Connection failed: ${messageOf(error)}`);
			}
		},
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
		callback: () => plugin.service.showLastReport(),
	});

	plugin.addRibbonIcon('refresh-cw', 'Sync vault', () => {
		void runSync(plugin, () => plugin.service.syncVault());
	});
}
