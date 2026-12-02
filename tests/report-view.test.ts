import { expect, test } from 'bun:test';
import type { SyncOutcome, SyncResult } from '../src/sync/engine';
import {
	buildReportModel,
	type ReportDetail,
	type ReportModel,
} from '../src/sync/report-view';
import type { CardEntry } from '../src/types';
import { entry } from './helpers';

function resultWith(overrides: Partial<SyncResult> = {}): SyncResult {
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
		entries: [],
		...overrides,
	};
}

function lookupFrom(
	cards: Record<string, CardEntry>,
): (cardId: string) => CardEntry | undefined {
	return (cardId) => cards[cardId];
}

const noLookup = (): CardEntry | undefined => undefined;

function detailsOf(model: ReportModel): ReportDetail[] {
	return model.details;
}

test('a clean result reports synced cards and stat tiles', () => {
	const entries: SyncOutcome[] = [
		{ cardId: 'a', action: 'created', kind: null },
		{ cardId: 'b', action: 'created', kind: null },
		{ cardId: 'c', action: 'updated', kind: null },
	];
	const model = buildReportModel(
		resultWith({ created: 2, updated: 1, skipped: 3, entries }),
		noLookup,
		4200,
	);

	expect(model.state).toBe('clean');
	expect(model.headline).toBe('3 cards synced');
	expect(model.subtitle).toBe('Your notes and Anki match.');
	expect(model.stats).toEqual([
		{ label: 'Created', value: 2, tone: 'default' },
		{ label: 'Updated', value: 1, tone: 'default' },
		{ label: 'Unchanged', value: 3, tone: 'default' },
		{ label: 'Failed', value: 0, tone: 'default' },
	]);
	expect(model.groups).toEqual([]);
	expect(model.attentionCount).toBe(0);
	expect(model.retryCount).toBe(0);
	expect(model.detailTotal).toBe(3);
	expect(model.durationMs).toBe(4200);
});

test('a clean no-op run never prints a card total', () => {
	const model = buildReportModel(resultWith({ skipped: 6 }), noLookup, 0);

	expect(model.state).toBe('clean');
	expect(model.headline).toBe('Everything is in sync');
	expect(model.subtitle).toBe('Nothing changed since the last sync.');
	expect(model.headline).not.toContain('0 cards');
});

test('connection failures and needs-review cards become separate groups', () => {
	const cards = {
		c1: entry('c1', 'note-1', 'h-c1', { preview: 'cat', file: 'A.md' }),
		r1: entry('r1', null, 'h-r1', { preview: 'dog', file: 'B.md' }),
	};
	const model = buildReportModel(
		resultWith({
			skipped: 5,
			failed: 1,
			needsReview: 1,
			needsReviewIds: ['r1'],
			entries: [
				{ cardId: 'c1', action: 'failed', kind: 'connection' },
				{ cardId: 'r1', action: 'needsReview', kind: 'unknownOutcome' },
			],
			errors: [
				{
					cardId: 'c1',
					message: 'Connection refused',
					kind: 'connection',
					file: 'A.md',
				},
			],
		}),
		lookupFrom(cards),
		1000,
	);

	expect(model.state).toBe('attention');
	expect(model.attentionCount).toBe(2);
	expect(model.retryCount).toBe(1);
	expect(model.retryIds).toEqual(['c1']);
	expect(model.headline).toBe('0 synced · 2 need attention');
	expect(model.groups.map((group) => group.id)).toEqual([
		'connection',
		'needsReview',
	]);
	expect(model.groups[0]?.actions).toEqual(['retry', 'openInAnki']);
	expect(model.groups[1]?.actions).toEqual(['openInAnki', 'retryAnyway']);
	expect(model.groups[0]?.cards).toEqual([
		{ cardId: 'c1', preview: 'cat', file: 'A.md', noteId: 'note-1' },
	]);
	expect(model.groups[1]?.cards).toEqual([
		{ cardId: 'r1', preview: 'dog', file: 'B.md', noteId: null },
	]);
});

test('a card-less validation error exposes its file for Open note', () => {
	const model = buildReportModel(
		resultWith({
			errors: [
				{
					cardId: null,
					message: 'A.md:3 Bad block',
					kind: 'validation',
					file: 'A.md',
					line: 3,
				},
			],
		}),
		noLookup,
		0,
	);

	const group = model.groups.find((candidate) => candidate.id === 'validation');
	expect(model.state).toBe('attention');
	expect(model.attentionCount).toBe(1);
	expect(group?.cards).toEqual([
		{
			cardId: '',
			preview: 'A.md:3 Bad block',
			file: 'A.md',
			noteId: null,
		},
	]);
	expect(group?.file).toBe('A.md');
	expect(group?.actions).toEqual(['openNote']);
	expect(group?.title).toBe('Some cards need an edit');
});

test('retryCount and attentionCount include every attention source', () => {
	const entries: SyncOutcome[] = [
		{ cardId: 'f1', action: 'failed', kind: 'validation' },
		{ cardId: 'r1', action: 'needsReview', kind: 'unknownOutcome' },
		{ cardId: 'c1', action: 'created', kind: null },
	];
	const model = buildReportModel(
		resultWith({
			failed: 1,
			needsReview: 1,
			needsReviewIds: ['r1'],
			entries,
			ambiguous: [{ file: 'A.md', lineStart: 3, reason: 'duplicate' }],
			errors: [
				{
					cardId: null,
					message: 'A.md:9 bad block',
					kind: 'validation',
					file: 'A.md',
					line: 9,
				},
			],
		}),
		noLookup,
		0,
	);

	expect(model.retryCount).toBe(0);
	expect(model.retryIds).toEqual([]);
	expect(model.detailTotal).toBe(3);
	expect(model.attentionCount).toBe(4);
});

test('ambiguous blocks form their own group and need attention', () => {
	const model = buildReportModel(
		resultWith({
			ambiguous: [{ file: 'A.md', lineStart: 3, reason: 'duplicate' }],
		}),
		noLookup,
		0,
	);

	const group = model.groups.find((candidate) => candidate.id === 'ambiguous');
	expect(model.state).toBe('attention');
	expect(model.attentionCount).toBe(1);
	expect(group?.title).toBe('A card needs a decision');
	expect(group?.file).toBe('A.md');
	expect(group?.actions).toEqual(['openNote']);
	expect(group?.cards).toHaveLength(1);
});

test('details map actions and fall back when a card lookup misses', () => {
	const cards = {
		a: entry('a', 'note-a', 'h-a', { preview: 'Alpha', file: 'Alpha.md' }),
		r: entry('r', null, 'h-r', { preview: 'Review', file: 'Review.md' }),
	};
	const entries: SyncOutcome[] = [
		{ cardId: 'a', action: 'created', kind: null },
		{ cardId: 'ghost', action: 'updated', kind: null },
		{ cardId: 's', action: 'skipped', kind: null },
		{ cardId: 'f', action: 'failed', kind: 'connection' },
		{ cardId: 'r', action: 'needsReview', kind: 'unknownOutcome' },
	];
	const model = buildReportModel(
		resultWith({ entries }),
		lookupFrom(cards),
		0,
	);

	expect(detailsOf(model)).toEqual([
		{
			cardId: 'a',
			preview: 'Alpha',
			file: 'Alpha.md',
			action: 'created',
		},
		{ cardId: 'ghost', preview: 'ghost', file: '', action: 'updated' },
		{ cardId: 's', preview: 's', file: '', action: 'skipped' },
		{ cardId: 'f', preview: 'f', file: '', action: 'failed' },
		{
			cardId: 'r',
			preview: 'Review',
			file: 'Review.md',
			action: 'needsReview',
		},
	]);
});

test('details stop at fifty rows but report the full total', () => {
	const entries: SyncOutcome[] = Array.from({ length: 51 }, (_, index) => ({
		cardId: `card-${index}`,
		action: 'created' as const,
		kind: null,
	}));
	const model = buildReportModel(
		resultWith({ created: 51, entries }),
		noLookup,
		0,
	);

	expect(model.details).toHaveLength(50);
	expect(model.detailTotal).toBe(51);
});

test('groups every failure kind with its title and actions', () => {
	const entries: SyncOutcome[] = [
		{ cardId: 'v', action: 'failed', kind: 'validation' },
		{ cardId: 'c', action: 'failed', kind: 'conflict' },
		{ cardId: 'm', action: 'failed', kind: 'modelChange' },
		{ cardId: 'u', action: 'failed', kind: 'unsupported' },
		{ cardId: 'r', action: 'failed', kind: 'unknownOutcome' },
	];
	const model = buildReportModel(
		resultWith({ failed: 4, needsReview: 1, entries }),
		noLookup,
		0,
	);

	expect(model.groups.map((group) => group.id)).toEqual([
		'validation',
		'conflict',
		'modelChange',
		'unsupported',
		'needsReview',
	]);
	expect(model.groups.map((group) => group.title)).toEqual([
		'Some cards need an edit',
		'A card changed in Anki',
		'The note type changed',
		'AnkiConnect is missing a capability',
		'The write may have landed',
	]);
	expect(model.groups.map((group) => group.actions)).toEqual([
		['editCard'],
		['openInAnki'],
		['editCard'],
		[],
		['openInAnki', 'retryAnyway'],
	]);
	expect(model.retryIds).toEqual(['c', 'u']);
});

test('a carded error without an outcome entry still joins its group', () => {
	const model = buildReportModel(
		resultWith({
			failed: 1,
			errors: [
				{
					cardId: 'e1',
					message: 'Connection refused',
					kind: 'connection',
					file: 'E.md',
				},
			],
		}),
		noLookup,
		0,
	);

	const group = model.groups.find((candidate) => candidate.id === 'connection');
	expect(model.attentionCount).toBe(1);
	expect(group?.cards).toEqual([
		{ cardId: 'e1', preview: 'e1', file: '', noteId: null },
	]);
});

test('a carded unknown-outcome error joins needs review', () => {
	const model = buildReportModel(
		resultWith({
			needsReview: 1,
			errors: [
				{
					cardId: 'r1',
					message: 'Anki did not reply in time',
					kind: 'unknownOutcome',
				},
			],
		}),
		noLookup,
		0,
	);

	const group = model.groups.find((candidate) => candidate.id === 'needsReview');
	expect(model.attentionCount).toBe(1);
	expect(group?.cards).toHaveLength(1);
});

test('a failed stat is marked bad', () => {
	const model = buildReportModel(
		resultWith({ failed: 1, entries: [{ cardId: 'f', action: 'failed', kind: 'conflict' }] }),
		noLookup,
		0,
	);

	expect(model.stats.find((stat) => stat.label === 'Failed')).toEqual({
		label: 'Failed',
		value: 1,
		tone: 'bad',
	});
});
