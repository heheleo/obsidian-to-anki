import type { CardEntry, ErrorKind } from '../types';
import type { SyncError, SyncOutcome, SyncResult } from './engine';

export type ReportTone = 'error' | 'warning';

export type ReportActionKind =
	| 'retry'
	| 'retryAnyway'
	| 'openInAnki'
	| 'editCard'
	| 'openNote';

export interface ReportCard {
	cardId: string;
	preview: string;
	file: string;
	noteId: string | null;
}

export interface ReportGroup {
	id: string;
	tone: ReportTone;
	title: string;
	detail: string;
	cards: ReportCard[];
	actions: ReportActionKind[];
	file?: string;
}

export interface ReportStat {
	label: string;
	value: number;
	tone: 'default' | 'bad';
}

export interface ReportDetail {
	cardId: string;
	preview: string;
	file: string;
	action: 'created' | 'updated' | 'skipped' | 'failed' | 'needsReview';
}

export interface ReportModel {
	state: 'clean' | 'attention';
	headline: string;
	subtitle: string;
	stats: ReportStat[];
	groups: ReportGroup[];
	details: ReportDetail[];
	attentionCount: number;
	retryCount: number;
	retryIds: string[];
	detailTotal: number;
	durationMs: number;
}

const DETAIL_LIMIT = 50;

interface GroupMeta {
	title: string;
	detail: string;
	tone: ReportTone;
}

const GROUP_META: Record<string, GroupMeta> = {
	connection: {
		title: 'AnkiConnect stopped responding',
		detail: 'Anki may be closed or restarting. Retry after it finishes loading.',
		tone: 'error',
	},
	validation: {
		title: 'Some cards need an edit',
		detail: 'These blocks need a fix before they can sync.',
		tone: 'warning',
	},
	conflict: {
		title: 'A card changed in Anki',
		detail: 'The note is open in Anki. Close it, then retry.',
		tone: 'warning',
	},
	modelChange: {
		title: 'The note type changed',
		detail: 'Edit the card or delete the Anki note before syncing again.',
		tone: 'warning',
	},
	unsupported: {
		title: 'AnkiConnect is missing a capability',
		detail: 'AnkiConnect does not support this request. Update the add-on, then retry.',
		tone: 'error',
	},
	needsReview: {
		title: 'The write may have landed',
		detail: 'Anki did not reply in time. Retrying could create a duplicate note.',
		tone: 'warning',
	},
	ambiguous: {
		title: 'A card needs a decision',
		detail: 'A block matches more than one Anki note. Open the note and remove the duplicate card ID.',
		tone: 'warning',
	},
};

const GROUP_ORDER = [
	'connection',
	'validation',
	'conflict',
	'modelChange',
	'unsupported',
	'needsReview',
	'ambiguous',
];

function groupKey(kind: ErrorKind): string {
	return kind === 'unknownOutcome' ? 'needsReview' : kind;
}

function reportCard(
	cardId: string,
	lookup: (cardId: string) => CardEntry | undefined,
): ReportCard {
	const card = lookup(cardId);
	return {
		cardId,
		preview: card ? card.preview : cardId,
		file: card?.file ?? '',
		noteId: card?.noteId ?? null,
	};
}

function detailOf(
	outcome: SyncOutcome,
	lookup: (cardId: string) => CardEntry | undefined,
): ReportDetail {
	const card = lookup(outcome.cardId);
	return {
		cardId: outcome.cardId,
		preview: card ? card.preview : outcome.cardId,
		file: card?.file ?? '',
		action: outcome.action,
	};
}

function createGroup(key: string): ReportGroup {
	const meta = GROUP_META[key] ?? GROUP_META.validation!;
	return {
		id: key,
		tone: meta.tone,
		title: meta.title,
		detail: meta.detail,
		cards: [],
		actions: [],
	};
}

function actionsFor(
	group: ReportGroup,
	cardless: boolean,
): ReportActionKind[] {
	switch (group.id) {
		case 'connection':
			return ['retry', 'openInAnki'];
		case 'validation': {
			const actions: ReportActionKind[] = [];
			if (group.cards.some((card) => card.cardId !== '')) {
				actions.push('editCard');
			}
			if (cardless && group.file) actions.push('openNote');
			return actions;
		}
		case 'conflict':
			return ['openInAnki'];
		case 'modelChange':
			return ['editCard'];
		case 'needsReview':
			return ['openInAnki', 'retryAnyway'];
		case 'ambiguous':
			return ['openNote'];
		default:
			return [];
	}
}

export function buildReportModel(
	result: SyncResult,
	lookup: (cardId: string) => CardEntry | undefined,
	durationMs: number,
): ReportModel {
	const failedKinds = new Map<string, ErrorKind>();
	const needsReviewIds = new Set<string>();
	for (const outcome of result.entries) {
		if (outcome.action === 'needsReview') {
			needsReviewIds.add(outcome.cardId);
		} else if (outcome.action === 'failed') {
			if (outcome.kind === 'unknownOutcome') {
				needsReviewIds.add(outcome.cardId);
			} else {
				failedKinds.set(outcome.cardId, outcome.kind ?? 'validation');
			}
		}
	}
	for (const cardId of result.needsReviewIds) needsReviewIds.add(cardId);

	const cardlessErrors: SyncError[] = [];
	for (const error of result.errors) {
		if (error.cardId === null) {
			cardlessErrors.push(error);
			continue;
		}
		if (
			!failedKinds.has(error.cardId) &&
			!needsReviewIds.has(error.cardId)
		) {
			if (error.kind === 'unknownOutcome') {
				needsReviewIds.add(error.cardId);
			} else {
				failedKinds.set(error.cardId, error.kind);
			}
		}
	}

	const groups = new Map<string, ReportGroup>();
	const getGroup = (key: string): ReportGroup => {
		const existing = groups.get(key);
		if (existing) return existing;
		const group = createGroup(key);
		groups.set(key, group);
		return group;
	};

	for (const [cardId, kind] of failedKinds) {
		getGroup(groupKey(kind)).cards.push(reportCard(cardId, lookup));
	}

	const cardlessGroupIds = new Set<string>();
	for (const error of cardlessErrors) {
		const key = groupKey(error.kind);
		const group = getGroup(key);
		cardlessGroupIds.add(key);
		if (error.file && !group.file) group.file = error.file;
		group.cards.push({
			cardId: '',
			preview: error.message,
			file: error.file ?? '',
			noteId: null,
		});
	}

	for (const cardId of needsReviewIds) {
		getGroup('needsReview').cards.push(reportCard(cardId, lookup));
	}

	if (result.ambiguous.length > 0) {
		const ambiguous = getGroup('ambiguous');
		ambiguous.cards = result.ambiguous.map((entry) => ({
			cardId: '',
			preview: entry.reason,
			file: `${entry.file}:${entry.lineStart}`,
			noteId: null,
		}));
		const first = result.ambiguous[0];
		if (first) ambiguous.file = first.file;
	}

	for (const group of groups.values()) {
		group.actions = actionsFor(group, cardlessGroupIds.has(group.id));
	}

	const ordered = GROUP_ORDER.flatMap((key) => {
		const group = groups.get(key);
		return group ? [group] : [];
	});

	const retryIds: string[] = [];
	const seenRetry = new Set<string>();
	for (const outcome of result.entries) {
		if (
			outcome.action !== 'failed' ||
			outcome.kind === 'unknownOutcome' ||
			outcome.kind === 'modelChange' ||
			outcome.kind === 'validation'
		) {
			continue;
		}
		if (seenRetry.has(outcome.cardId)) continue;
		seenRetry.add(outcome.cardId);
		retryIds.push(outcome.cardId);
	}

	const attentionCount =
		result.failed +
		result.needsReview +
		result.ambiguous.length +
		cardlessErrors.length;
	const state = attentionCount > 0 ? 'attention' : 'clean';
	const synced = result.created + result.updated;

	let headline: string;
	let subtitle: string;
	if (state === 'attention') {
		headline = `${synced} synced · ${attentionCount} ${
			attentionCount === 1 ? 'needs' : 'need'
		} attention`;
		subtitle = 'Some cards need a decision before they can sync.';
	} else if (synced === 0) {
		headline = 'Everything is in sync';
		subtitle = 'Nothing changed since the last sync.';
	} else {
		headline = `${synced} card${synced === 1 ? '' : 's'} synced`;
		subtitle = 'Your notes and Anki match.';
	}

	const stats: ReportStat[] = [
		{ label: 'Created', value: result.created, tone: 'default' },
		{ label: 'Updated', value: result.updated, tone: 'default' },
		{ label: 'Unchanged', value: result.skipped, tone: 'default' },
		{
			label: 'Failed',
			value: result.failed,
			tone: result.failed > 0 ? 'bad' : 'default',
		},
	];

	return {
		state,
		headline,
		subtitle,
		stats,
		groups: ordered,
		details: result.entries
			.slice(0, DETAIL_LIMIT)
			.map((outcome) => detailOf(outcome, lookup)),
		attentionCount,
		retryCount: retryIds.length,
		retryIds,
		detailTotal: result.entries.length,
		durationMs,
	};
}
