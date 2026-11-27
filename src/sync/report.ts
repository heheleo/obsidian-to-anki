import type { SyncError, SyncResult } from './engine';

export function describeError(error: SyncError): string {
	return error.cardId ? `${error.cardId}: ${error.message}` : error.message;
}

export function formatSyncReport(result: SyncResult): string {
	const summary = [
		`${result.created} created`,
		`${result.updated} updated`,
		`${result.skipped} skipped`,
		`${result.failed} failed`,
	];
	if (result.orphaned > 0) summary.push(`${result.orphaned} orphaned`);
	if (result.needsReview > 0) summary.push(`${result.needsReview} need review`);

	let report = summary.join(', ');
	if (result.errors.length > 0) {
		report += `\n${result.errors.map(describeError).join('\n')}`;
	}
	return report;
}
