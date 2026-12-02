const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;

/**
 * Short, locale-aware label for the last successful sync. `null` means the
 * card has never been synced.
 */
export function relativeTime(
	timestamp: number | null,
	now: number = Date.now(),
): string {
	if (timestamp === null) return 'Not synced yet';

	const elapsed = now - timestamp;
	if (elapsed < 45_000) return 'just now';
	if (elapsed < HOUR_MS) {
		return `${Math.max(1, Math.floor(elapsed / MINUTE_MS))} min ago`;
	}
	if (elapsed < DAY_MS) {
		return `${Math.floor(elapsed / HOUR_MS)} h ago`;
	}
	if (elapsed < 2 * DAY_MS) return 'yesterday';

	return new Date(timestamp).toLocaleDateString(undefined, {
		month: 'short',
		day: 'numeric',
	});
}
