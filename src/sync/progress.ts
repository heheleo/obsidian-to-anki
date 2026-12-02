export type SyncPhase = 'preparing' | 'writing' | 'saving';

export interface SyncProgress {
	phase: SyncPhase;
	done: number;
	total: number | null;
	current: { preview: string; deck: string } | null;
}

export type ProgressListener = (progress: SyncProgress) => void;

/**
 * Counts settled card writes for one sync run. `advance` is synchronous, so
 * concurrent updates share the counter without locking.
 */
export class ProgressTracker {
	private readonly total: number;
	private readonly onProgress: ProgressListener | undefined;
	private done = 0;
	private current: { preview: string; deck: string } | null = null;

	constructor(total: number, onProgress?: ProgressListener) {
		this.total = Math.max(0, total);
		this.onProgress = onProgress;
	}

	advance(current?: { preview: string; deck: string }): void {
		if (current) this.current = current;
		this.done = Math.min(this.total, this.done + 1);
		this.onProgress?.({
			phase: 'writing',
			done: this.done,
			total: this.total,
			current: this.current,
		});
	}
}
