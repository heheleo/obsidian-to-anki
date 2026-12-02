<script lang="ts">
	import type { Writable } from 'svelte/store';
	import type { CardStatus, ErrorKind, ParsedCard } from '../types';
	import { relativeTime } from '../utils/relative-time';
	import { buildClozeMarkdown, type ClozeToken } from './cloze-render';
	import {
		paintClozeTokens,
		setClozeRevealed,
		type PaintedCloze,
	} from './cloze-dom';
	import {
		clozePreview,
		parseClozeDisplay,
		type ClozeSegment,
	} from './cloze-display';
	import Icon from './common/Icon.svelte';

	interface Props {
		card: ParsedCard;
		status: Writable<CardStatus | 'unvalidated'>;
		message?: string;
		canSync: boolean;
		compact: Writable<boolean>;
		lastSyncedAt: Writable<number | null>;
		noteId: Writable<string | null>;
		error: Writable<string | null>;
		errorKind: Writable<ErrorKind | null>;
		onSync: () => void;
		onEdit: () => void;
		onOpenAnki: () => void;
		renderMarkdown: (element: HTMLElement, markdown: string) => Promise<void>;
	}

	let {
		card,
		status,
		message = '',
		canSync,
		compact,
		lastSyncedAt,
		noteId,
		error,
		errorKind,
		onSync,
		onEdit,
		onOpenAnki,
		renderMarkdown,
	}: Props = $props();

	const STATUS_LABELS: Record<CardStatus | 'unvalidated', string> = {
		new: 'New',
		modified: 'Modified',
		synced: 'Synced',
		error: 'Sync failed',
		needsReview: 'Needs review',
		orphaned: 'Orphaned',
		unvalidated: 'Connect to Anki',
	};

	const STATUS_ICONS: Record<CardStatus | 'unvalidated', string> = {
		new: 'file',
		modified: 'pencil',
		synced: 'check',
		error: 'alert',
		needsReview: 'clock',
		orphaned: 'x',
		unvalidated: 'plug',
	};

	let revealed = $state(false);
	const isErrorLike = $derived(
		$status === 'error' || $status === 'needsReview',
	);

	// Compact cards seed their expansion from the status. Only a status
	// transition re-opens them, so a routine refresh cannot collapse a card the
	// user opened by hand.
	let compactOpen = $state(
		$status === 'error' || $status === 'needsReview',
	);
	let previousStatus: CardStatus | 'unvalidated' = $status;
	$effect(() => {
		const next = $status;
		if (next === previousStatus) return;
		previousStatus = next;
		compactOpen = next === 'error' || next === 'needsReview';
	});

	const frontField = $derived(card.fieldNames[0] ?? '');
	const clozeField = $derived(card.clozeField ?? card.fieldNames[0] ?? '');
	const clozeSegments = $derived(
		card.kind === 'cloze'
			? parseClozeDisplay(card.fields[clozeField] ?? '')
			: [],
	);
	const deletions = $derived(
		clozeSegments.filter(
			(segment): segment is Extract<ClozeSegment, { type: 'cloze' }> =>
				segment.type === 'cloze',
		),
	);
	const clozeMarkdown = $derived(buildClozeMarkdown(clozeSegments, revealed));
	const clozeRender = $derived({
		markdown: clozeMarkdown.markdown,
		tokens: clozeMarkdown.tokens,
		revealed,
	});
	const backFields = $derived(
		(card.kind === 'cloze'
			? card.fieldNames.filter((name) => name !== clozeField)
			: card.fieldNames.slice(1)
		).filter((name) => (card.fields[name] ?? '').trim().length > 0),
	);
	const frontValue = $derived(card.fields[frontField] ?? '');
	const previewText = $derived(
		card.kind === 'cloze'
			? clozePreview(clozeSegments, false)
			: card.preview || frontValue,
	);
	const statusLabel = $derived(STATUS_LABELS[$status]);
	const statusIcon = $derived(STATUS_ICONS[$status]);
	const errorIcon = $derived(
		$status === 'needsReview'
			? 'clock'
			: $errorKind === 'connection'
				? 'plug'
				: 'alert',
	);
	const errorText = $derived(
		($error ?? message) ||
			($status === 'needsReview'
				? 'This card needs review in Anki before it can sync again.'
				: 'Sync failed. Check that Anki is running, then retry.'),
	);

	function markdownField(node: HTMLElement, value: string) {
		void renderMarkdown(node, value);
		return {
			update: (next: string) => void renderMarkdown(node, next),
		};
	}

	interface ClozeFieldParams {
		markdown: string;
		tokens: Map<string, ClozeToken>;
		revealed: boolean;
	}

	function clozeMarkdownField(node: HTMLElement, value: ClozeFieldParams) {
		let sequence = 0;
		let signature = '';
		let records: PaintedCloze[] = [];
		let lastRequested = false;

		const signatureOf = (next: ClozeFieldParams): string => {
			let result = next.markdown;
			for (const [key, token] of next.tokens) {
				result += `\u0001${key}\u0002${token.answer}\u0003${token.hint ?? ''}\u0003${token.group}`;
			}
			return result;
		};

		const paint = async (next: ClozeFieldParams) => {
			const run = ++sequence;
			const nextSignature = signatureOf(next);
			const contentChanged = nextSignature !== signature;
			const revealChanged = next.revealed !== lastRequested;
			if (!contentChanged && !revealChanged) return;
			lastRequested = next.revealed;

			// The private-use tokens must never paint; hide the field only while
			// its Markdown is being replaced. A reveal-only update keeps the
			// existing field visible.
			if (contentChanged) node.style.visibility = 'hidden';
			try {
				if (contentChanged) {
					await renderMarkdown(node, next.markdown);
					if (run !== sequence) return;
					signature = nextSignature;
					records = await paintClozeTokens(
						node,
						next.tokens,
						false,
						renderMarkdown,
					);
					if (run !== sequence) return;
				}
				if (next.revealed) {
					await setClozeRevealed(records, true, renderMarkdown);
					if (run !== sequence) return;
				} else {
					await setClozeRevealed(records, false);
				}
			} finally {
				if (run === sequence) node.style.visibility = '';
			}
		};
		void paint(value);
		return {
			update: (next: ClozeFieldParams) => void paint(next),
		};
	}
</script>

<article
	class="anki-card anki-status-{$status}"
	class:is-compact={$compact}
	class:is-cloze={card.kind === 'cloze'}
	class:is-error={isErrorLike}
	class:is-revealed={revealed}
	class:is-open={$compact && compactOpen}
>
	{#if $compact}
		<div class="compact-head">
			<button
				class="icon-btn compact-chevron"
				type="button"
				aria-expanded={compactOpen}
				onclick={() => (compactOpen = !compactOpen)}
			>
				<Icon name="chevron" size={16} />
				<span class="anki-sr-only">
					{compactOpen ? 'Collapse card' : 'Expand card'}
				</span>
			</button>
			<span class="status-pill">
				<Icon name={statusIcon} size={12} />
				{statusLabel}
			</span>
			<span class="compact-preview">{previewText}</span>
			<span class="compact-meta">{card.model}</span>
			<span class="compact-actions">
				<button
					class="icon-btn"
					type="button"
					disabled={!canSync}
					onclick={onEdit}
				>
					<Icon name="pencil" size={14} />
					<span class="anki-sr-only">Edit card</span>
				</button>
				<button
					class="icon-btn"
					type="button"
					disabled={!canSync || $noteId === null}
					onclick={onOpenAnki}
				>
					<Icon name="external" size={14} />
					<span class="anki-sr-only">Open in Anki</span>
				</button>
				<button
					class="icon-btn"
					type="button"
					disabled={!canSync}
					onclick={onSync}
				>
					<Icon name="refresh" size={14} />
					<span class="anki-sr-only">Sync card</span>
				</button>
			</span>
		</div>
	{/if}

	{#if !$compact || compactOpen}
		<div class="card-body">
			{#if !$compact}
				<header class="card-head">
					<span class="card-meta">
						<span class="model">{card.model}</span>
						<span class="crumb">/</span>
						<span class="deck">{card.deck}</span>
					</span>
					<span class="status-pill">
						<Icon name={statusIcon} size={12} />
						{statusLabel}
					</span>
				</header>
			{/if}

			{#if card.tags.length > 0}
				<div class="tag-row">
					{#each card.tags as tag}
						<span class="tag">#{tag}</span>
					{/each}
				</div>
			{/if}

			{#if card.kind === 'cloze'}
				<div class="front-text" use:clozeMarkdownField={clozeRender}></div>
				<div class="cloze-count">
					<Icon name={revealed ? 'eye-off' : 'eye'} size={13} />
					<span>
						{#if revealed}
							Answers shown
						{:else}
							{deletions.length}
							{deletions.length === 1 ? 'cloze deletion' : 'cloze deletions'}
						{/if}
					</span>
				</div>
			{:else}
				<div class="front-text" use:markdownField={frontValue}></div>
			{/if}

			<div class="reveal-row">
				<button
					class="reveal-btn"
					type="button"
					aria-expanded={revealed}
					onclick={() => (revealed = !revealed)}
				>
					<Icon name={revealed ? 'eye-off' : 'eye'} size={14} />
					{revealed ? 'Hide answer' : 'Reveal answer'}
				</button>
			</div>

			{#if revealed && backFields.length > 0}
				<div class="answer">
					{#each backFields as field}
						<div class="back-field">
							<span class="field-label">{field}</span>
							<div use:markdownField={card.fields[field] ?? ''}></div>
						</div>
					{/each}
				</div>
			{/if}

			{#if isErrorLike}
				<div class="inline-error" role="alert">
					<Icon name={errorIcon} size={15} />
					<div class="error-copy">
						<p>{errorText}</p>
						<div class="fix-row">
							<button
								class="error-btn"
								type="button"
								disabled={!canSync}
								onclick={onSync}
							>
								{$status === 'needsReview' ? 'Retry anyway' : 'Retry'}
							</button>
							<button
								class="error-btn"
								type="button"
								disabled={!canSync}
								onclick={onEdit}
							>
								Edit
							</button>
						</div>
					</div>
				</div>
			{:else if message}
				<p class="card-message">{message}</p>
			{/if}

			<footer class="card-foot">
				<span class="synced-at">
					<Icon name="clock" size={13} />
					{$lastSyncedAt === null
						? relativeTime(null)
						: `Synced ${relativeTime($lastSyncedAt)}`}
				</span>
				<div class="card-actions">
					<button
						class="btn"
						type="button"
						disabled={!canSync}
						onclick={onEdit}
					>
						<Icon name="pencil" size={14} />Edit
					</button>
					<button
						class="btn"
						type="button"
						disabled={!canSync || $noteId === null}
						onclick={onOpenAnki}
					>
						<Icon name="external" size={14} />Anki
					</button>
					<button
						class="btn btn-primary"
						type="button"
						disabled={!canSync}
						onclick={onSync}
					>
						<Icon name="refresh" size={14} />{isErrorLike
							? $status === 'needsReview'
								? 'Retry anyway'
								: 'Retry'
							: 'Sync'}
					</button>
				</div>
			</footer>
		</div>
	{/if}
</article>

<style>
	.anki-sr-only {
		position: absolute;
		width: 1px;
		height: 1px;
		padding: 0;
		margin: -1px;
		overflow: hidden;
		clip: rect(0, 0, 0, 0);
		white-space: nowrap;
		border: 0;
	}

	.anki-card {
		background: var(--background-primary);
		border: 1px solid var(--background-modifier-border);
		border-left: 3px solid var(--color-green);
		border-radius: 9px;
		padding: 11px 13px 9px;
		margin: 8px 0;
		color: var(--text-normal);
		font-size: var(--font-ui-small);
	}

	.anki-card.anki-status-new {
		border-left-color: var(--color-blue);
	}

	.anki-card.anki-status-modified,
	.anki-card.anki-status-needsReview {
		border-left-color: var(--color-orange);
	}

	.anki-card.anki-status-error,
	.anki-card.anki-status-orphaned {
		border-left-color: var(--color-red);
	}

	.anki-card.anki-status-unvalidated {
		border-left-color: var(--background-modifier-border);
	}

	.anki-card.is-compact {
		padding: 0;
	}

	.card-head,
	.compact-head {
		display: flex;
		align-items: center;
		gap: 8px;
	}

	.card-head {
		justify-content: space-between;
	}

	.card-meta {
		display: flex;
		align-items: center;
		gap: 6px;
		min-width: 0;
		font-size: var(--font-ui-smaller);
		color: var(--text-faint);
	}

	.model {
		color: var(--text-muted);
		font-weight: 600;
	}

	.crumb {
		opacity: 0.5;
	}

	.deck {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.status-pill {
		display: inline-flex;
		align-items: center;
		gap: 4px;
		padding: 2px 7px;
		border-radius: 999px;
		font-size: var(--font-ui-smaller);
		font-weight: 600;
		letter-spacing: 0.015em;
		white-space: nowrap;
		color: var(--text-muted);
		background: var(--background-modifier-border);
	}

	.anki-status-new .status-pill {
		color: var(--color-blue);
		background: color-mix(in srgb, var(--color-blue) 12%, transparent);
	}

	.anki-status-modified .status-pill,
	.anki-status-needsReview .status-pill {
		color: var(--color-orange);
		background: color-mix(in srgb, var(--color-orange) 13%, transparent);
	}

	.anki-status-synced .status-pill {
		color: var(--color-green);
		background: color-mix(in srgb, var(--color-green) 13%, transparent);
	}

	.anki-status-error .status-pill,
	.anki-status-orphaned .status-pill {
		color: var(--color-red);
		background: color-mix(in srgb, var(--color-red) 13%, transparent);
	}

	.tag-row {
		display: flex;
		flex-wrap: wrap;
		gap: 4px;
		margin-top: 8px;
	}

	.tag {
		padding: 0 5px;
		border: 1px solid var(--background-modifier-border);
		border-radius: 4px;
		background: var(--background-secondary);
		color: var(--text-muted);
		font-size: var(--font-ui-smaller);
		line-height: 1.6;
	}

	.front-text {
		margin: 12px 0;
		font-size: var(--font-ui-medium);
		font-weight: 500;
		line-height: 1.5;
		word-break: break-word;
	}

	.front-text :global(p) {
		margin: 0 0 6px;
	}

	.front-text :global(p:last-child) {
		margin-bottom: 0;
	}

	.cloze-count {
		display: inline-flex;
		align-items: center;
		gap: 5px;
		margin-top: -4px;
		color: var(--text-faint);
		font-size: var(--font-ui-smaller);
	}

	.reveal-row {
		margin-top: 10px;
	}

	.is-cloze .front-text {
		font-size: var(--font-ui-medium);
	}

	.anki-card.is-revealed .reveal-btn {
		border-style: solid;
		background: var(--background-secondary);
	}

	.reveal-btn {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		width: 100%;
		gap: 5px;
		padding: 8px 12px;
		border: 1px dashed var(--background-modifier-border);
		border-radius: 6px;
		background: transparent;
		color: var(--text-muted);
		font-size: var(--font-ui-smaller);
		font-weight: 500;
		cursor: pointer;
	}

	.reveal-btn:hover {
		background: var(--background-modifier-hover);
		color: var(--text-normal);
		border-color: var(--background-modifier-border-hover);
	}

	.answer {
		margin-top: 10px;
		padding-top: 8px;
		border-top: 1px solid var(--background-modifier-border);
	}

	.back-field + .back-field {
		margin-top: 8px;
	}

	.field-label {
		display: block;
		margin-bottom: 3px;
		color: var(--text-faint);
		font-size: var(--font-ui-smaller);
		font-weight: 600;
		letter-spacing: 0.08em;
		text-transform: uppercase;
	}

	:global(.anki-cloze-blank) {
		display: inline-block;
		min-width: 2.6em;
		padding: 0 4px;
		border-radius: 3px;
		border-bottom: 2px solid var(--interactive-accent);
		background: var(--background-modifier-border);
		color: var(--text-muted);
		line-height: 1.35;
	}

	:global(.anki-cloze-answer) {
		padding: 0 3px;
		border-radius: 3px;
		color: var(--color-green);
		background: color-mix(in srgb, var(--color-green) 14%, transparent);
	}

	.inline-error {
		display: flex;
		align-items: flex-start;
		gap: 7px;
		margin-top: 10px;
		padding: 7px 9px;
		border-radius: 7px;
		color: var(--color-red);
		background: color-mix(in srgb, var(--color-red) 11%, transparent);
		font-size: var(--font-ui-smaller);
		line-height: 1.45;
	}

	.anki-status-needsReview .inline-error {
		color: var(--color-orange);
		background: color-mix(in srgb, var(--color-orange) 12%, transparent);
	}

	.inline-error p {
		margin: 0;
	}

	.error-copy {
		min-width: 0;
	}

	.fix-row {
		display: flex;
		gap: 6px;
		margin-top: 5px;
	}

	.error-btn {
		padding: 2px 7px;
		border: 1px solid color-mix(in srgb, currentColor 35%, transparent);
		border-radius: 5px;
		background: transparent;
		color: inherit;
		font-size: var(--font-ui-smaller);
		cursor: pointer;
	}

	.error-btn:hover:not(:disabled) {
		background: color-mix(in srgb, currentColor 10%, transparent);
	}

	.error-btn:disabled {
		opacity: 0.45;
		cursor: not-allowed;
	}

	.card-message {
		margin: 8px 0 0;
		color: var(--text-muted);
		font-size: var(--font-ui-smaller);
	}

	.card-foot {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 8px;
		margin-top: 12px;
		padding-top: 9px;
		border-top: 1px solid var(--background-modifier-border);
	}

	.synced-at {
		display: inline-flex;
		align-items: center;
		gap: 5px;
		color: var(--text-faint);
		font-size: var(--font-ui-smaller);
		white-space: nowrap;
	}

	.card-actions {
		display: inline-flex;
		align-items: center;
		gap: 2px;
		margin-left: auto;
	}

	.btn {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		gap: 5px;
		padding: 4px 9px;
		border: 1px solid transparent;
		border-radius: 6px;
		background: transparent;
		color: var(--text-muted);
		font-size: var(--font-ui-smaller);
		font-weight: 500;
		line-height: 1.4;
		white-space: nowrap;
		cursor: pointer;
	}

	.btn:hover:not(:disabled) {
		background: var(--background-modifier-hover);
		color: var(--text-normal);
	}

	.btn:disabled {
		opacity: 0.45;
		cursor: not-allowed;
	}

	.btn-primary {
		border-color: var(--background-modifier-border);
		background: var(--background-primary);
		color: var(--text-normal);
	}

	.btn-primary:hover:not(:disabled) {
		border-color: var(--background-modifier-border-hover);
		background: var(--background-modifier-hover);
	}

	.icon-btn {
		display: grid;
		place-items: center;
		width: 24px;
		height: 24px;
		padding: 0;
		border: 0;
		border-radius: 5px;
		background: transparent;
		color: var(--text-faint);
		cursor: pointer;
	}

	.icon-btn:hover:not(:disabled) {
		background: var(--background-modifier-hover);
		color: var(--text-normal);
	}

	.icon-btn:disabled {
		opacity: 0.4;
		cursor: not-allowed;
	}

	.compact-head {
		padding: 5px 8px;
	}

	.compact-chevron :global(svg) {
		transition: transform 0.18s ease;
	}

	.is-open .compact-chevron :global(svg) {
		transform: rotate(90deg);
	}

	.compact-preview {
		flex: 1;
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		color: var(--text-normal);
		font-size: var(--font-ui-small);
	}

	.compact-meta {
		color: var(--text-faint);
		font-size: var(--font-ui-smaller);
		white-space: nowrap;
	}

	.compact-actions {
		display: inline-flex;
		gap: 2px;
		opacity: 0;
		transition: opacity 0.15s ease;
	}

	.anki-card:hover .compact-actions,
	.anki-card:focus-within .compact-actions,
	.anki-card.is-open .compact-actions {
		opacity: 1;
	}

	.is-compact .card-body {
		padding: 2px 12px 11px 40px;
	}

	.is-compact.is-open .card-body {
		border-top: 1px solid var(--background-modifier-border);
	}

	.is-compact .front-text {
		margin: 10px 0 8px;
		font-size: var(--font-ui-small);
	}
</style>
