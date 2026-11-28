<script lang="ts">
	import type { Writable } from 'svelte/store';
	import type { CardStatus, ParsedCard } from '../types';
	import { parseClozeDisplay } from './cloze-display';

	interface Props {
		card: ParsedCard;
		status: Writable<CardStatus | 'unvalidated'>;
		message?: string;
		canSync: boolean;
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
		onSync,
		onEdit,
		onOpenAnki,
		renderMarkdown,
	}: Props = $props();

	let revealed = $state(false);

	const firstField = $derived(card.fieldNames[0] ?? '');
	const backFields = $derived(card.fieldNames.slice(1));
	const frontValue = $derived(card.fields[firstField] ?? '');
	const clozeSegments = $derived(
		card.kind === 'cloze' ? parseClozeDisplay(frontValue) : [],
	);
	const statusLabel = $derived(
		$status === 'needsReview' ? 'needs review' : $status,
	);

	function markdownField(node: HTMLElement, value: string) {
		void renderMarkdown(node, value);
		return {
			update: (next: string) => void renderMarkdown(node, next),
		};
	}
</script>

<div class="anki-card" class:is-cloze={card.kind === 'cloze'}>
	<header class="anki-card-header">
		<div class="anki-card-meta">
			<strong>{card.model}</strong>
			<span class="anki-card-deck">{card.deck}</span>
		</div>
		<span class="anki-card-status status-{$status}">{statusLabel}</span>
	</header>

	{#if card.tags.length > 0}
		<div class="anki-card-tags">
			{#each card.tags as tag}<span class="anki-card-tag">#{tag}</span>{/each}
		</div>
	{/if}

	<div class="anki-card-body">
		{#if card.kind === 'cloze'}
			<div class="anki-card-field">
				{#each clozeSegments as segment}
					{#if segment.type === 'text'}
						<span>{segment.text}</span>
					{:else if revealed}
						<span class="anki-cloze revealed">{segment.answer}</span>
					{:else}
						<span class="anki-cloze">[{segment.hint ?? '...'}]</span>
					{/if}
				{/each}
			</div>
		{:else}
			<div class="anki-card-field" use:markdownField={frontValue}></div>
		{/if}

		{#if revealed && backFields.length > 0}
			{#each backFields as field}
				<div class="anki-card-field anki-card-back">
					<span class="anki-card-label">{field}</span>
					<div use:markdownField={card.fields[field] ?? ''}></div>
				</div>
			{/each}
		{/if}
	</div>

	{#if message}
		<p class="anki-card-message">{message}</p>
	{/if}

	<footer class="anki-card-footer">
		<button type="button" onclick={() => (revealed = !revealed)}>
			{revealed ? 'Hide answer' : 'Show answer'}
		</button>
		<button type="button" onclick={onEdit} disabled={!canSync}>Edit</button>
		<button type="button" onclick={onSync} disabled={!canSync}>Sync note</button>
		<button type="button" onclick={onOpenAnki} disabled={!canSync}>Open in Anki</button>
	</footer>
</div>

<style>
	.anki-card {
		border: 1px solid var(--background-modifier-border);
		border-radius: 8px;
		padding: 12px;
		margin: 8px 0;
		background: var(--background-primary);
		color: var(--text-normal);
	}

	.anki-card-header,
	.anki-card-footer,
	.anki-card-meta {
		display: flex;
		gap: 8px;
		align-items: center;
		flex-wrap: wrap;
	}

	.anki-card-header {
		justify-content: space-between;
		margin-bottom: 8px;
	}

	.anki-card-meta {
		font-size: var(--font-ui-small);
		color: var(--text-muted);
	}

	.anki-card-deck::before {
		content: '· ';
	}

	.anki-card-tags {
		display: flex;
		gap: 6px;
		flex-wrap: wrap;
		margin-bottom: 8px;
	}

	.anki-card-tag {
		font-size: var(--font-ui-smaller);
		color: var(--text-accent);
	}

	.anki-card-field {
		white-space: pre-wrap;
		margin: 6px 0;
	}

	.anki-card-back {
		border-top: 1px solid var(--background-modifier-border);
		padding-top: 6px;
	}

	.anki-card-label {
		font-size: var(--font-ui-smaller);
		color: var(--text-muted);
	}

	.anki-cloze {
		background: var(--text-highlight-bg);
		padding: 0 4px;
		border-radius: 3px;
	}

	.anki-cloze.revealed {
		background: var(--color-green);
		color: var(--text-on-accent);
	}

	.anki-card-status {
		font-size: var(--font-ui-smaller);
		padding: 2px 6px;
		border-radius: 999px;
		background: var(--background-modifier-border);
	}

	.status-synced {
		background: var(--color-green);
		color: var(--text-on-accent);
	}

	.status-error,
	.status-needsReview {
		background: var(--color-red);
		color: var(--text-on-accent);
	}

	.anki-card-message {
		color: var(--text-error);
		font-size: var(--font-ui-small);
	}

	.anki-card-footer {
		margin-top: 10px;
	}

	.anki-card-footer button {
		cursor: pointer;
	}
</style>
