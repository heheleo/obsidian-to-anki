<script lang="ts">
	import { onMount } from 'svelte';
	import type { Readable } from 'svelte/store';
	import type { SyncProgress } from '../../sync/progress';
	import Icon from '../common/Icon.svelte';

	interface Props {
		progress: Readable<SyncProgress | null>;
		title: string;
	}

	let { progress, title }: Props = $props();

	const view = $derived($progress);
	const phase = $derived(view?.phase ?? 'preparing');
	const total = $derived(view?.total ?? null);
	const done = $derived(view?.done ?? 0);
	const current = $derived(view?.current ?? null);

	const percent = $derived(
		total !== null && total > 0
			? Math.min(100, Math.round((done / total) * 100))
			: 0,
	);

	const phaseCopy = $derived.by(() => {
		if (phase === 'writing' && total === 0) return 'Nothing to write';
		if (phase === 'writing' && total !== null) {
			const cardNumber = Math.min(total, Math.max(1, done + 1));
			return `Writing card ${cardNumber} of ${total}`;
		}
		if (phase === 'saving') return 'Saving…';
		return 'Preparing notes…';
	});

	let elapsed = $state(0);

	onMount(() => {
		const started = Date.now();
		const timer = window.setInterval(() => {
			elapsed = Math.floor((Date.now() - started) / 1000);
		}, 250);
		return () => window.clearInterval(timer);
	});
</script>

<div class="anki-progress" aria-busy="true">
	<header class="anki-progress-hero">
		<div class="anki-progress-mark" aria-hidden="true">
			<span class="anki-progress-spinner"></span>
		</div>
		<div class="anki-progress-heading">
			<h2 class="anki-progress-title">{title}</h2>
			<p class="anki-progress-phase">{phaseCopy}</p>
		</div>
		<span class="anki-progress-clock">
			<Icon name="clock" size={14} />
			{elapsed}s
		</span>
	</header>

	<div class="anki-progress-body">
		{#if total !== null}
			<div class="anki-progress-meter">
				<div class="anki-progress-head">
					<span>{phaseCopy}</span>
					<span class="anki-progress-percent">{percent}%</span>
				</div>
				<div
					class="anki-progress-bar"
					role="progressbar"
					aria-valuemin="0"
					aria-valuemax={Math.max(total, 1)}
					aria-valuenow={done}
				>
					<span style:width={`${percent}%`}></span>
				</div>
			</div>
		{/if}

		{#if current}
			<div class="anki-progress-card">
				<span class="anki-progress-deck">{current.deck}</span>
				<p class="anki-progress-preview">{current.preview}</p>
			</div>
		{/if}

		<p class="anki-progress-note">
			Cards already written stay in Anki. This can't be cancelled.
		</p>
	</div>

	<footer class="anki-progress-footer">
		<span>{elapsed}s elapsed</span>
		<span>
			{#if total !== null}
				{Math.max(0, total - done)} card{Math.max(0, total - done) === 1
					? ''
					: 's'} left
			{:else}
				Reading notes
			{/if}
		</span>
	</footer>
</div>

<style>
	.anki-progress {
		display: flex;
		flex-direction: column;
		color: var(--text-normal);
	}

	.anki-progress-hero {
		display: flex;
		align-items: flex-start;
		gap: 13px;
		padding: 18px 32px 18px 20px;
		border-bottom: 1px solid var(--background-modifier-border);
	}

	.anki-progress-mark {
		width: 38px;
		height: 38px;
		border-radius: 11px;
		display: grid;
		place-items: center;
		flex: 0 0 auto;
		background: color-mix(in srgb, var(--interactive-accent) 14%, transparent);
	}

	.anki-progress-spinner {
		width: 17px;
		height: 17px;
		border-radius: 50%;
		border: 2px solid var(--background-modifier-border);
		border-top-color: var(--interactive-accent);
		animation: anki-progress-spin 0.8s linear infinite;
	}

	@keyframes anki-progress-spin {
		to {
			transform: rotate(360deg);
		}
	}

	.anki-progress-heading {
		min-width: 0;
		flex: 1;
	}

	.anki-progress-title {
		margin: 1px 0 3px;
		font-size: var(--font-ui-large);
		font-weight: var(--font-semibold);
		line-height: 1.25;
	}

	.anki-progress-phase {
		margin: 0;
		font-size: var(--font-ui-small);
		color: var(--text-muted);
	}

	.anki-progress-clock {
		display: inline-flex;
		align-items: center;
		gap: 4px;
		font-size: var(--font-ui-smaller);
		color: var(--text-faint);
		white-space: nowrap;
		padding-top: 2px;
		font-variant-numeric: tabular-nums;
	}

	.anki-progress-body {
		display: flex;
		flex-direction: column;
		gap: 14px;
		padding: 16px 20px 18px;
	}

	.anki-progress-meter {
		display: flex;
		flex-direction: column;
		gap: 6px;
	}

	.anki-progress-head {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 10px;
		font-size: var(--font-ui-smaller);
		color: var(--text-muted);
	}

	.anki-progress-percent {
		color: var(--text-faint);
		font-variant-numeric: tabular-nums;
	}

	.anki-progress-bar {
		height: 6px;
		border-radius: 999px;
		background: var(--background-modifier-border);
		overflow: hidden;
	}

	.anki-progress-bar span {
		display: block;
		height: 100%;
		border-radius: 999px;
		background: var(--interactive-accent);
		transition: width 0.35s ease;
	}

	.anki-progress-card {
		padding: 10px 12px;
		background: var(--background-secondary);
		border: 1px solid var(--background-modifier-border);
		border-radius: var(--radius-m);
	}

	.anki-progress-deck {
		font-size: var(--font-ui-smaller);
		color: var(--text-faint);
	}

	.anki-progress-preview {
		margin: 6px 0 0;
		font-size: var(--font-ui-medium);
		line-height: 1.45;
		overflow-wrap: anywhere;
	}

	.anki-progress-note {
		margin: 0;
		font-size: var(--font-ui-smaller);
		color: var(--text-faint);
		line-height: 1.55;
	}

	.anki-progress-footer {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 10px;
		padding: 10px 20px;
		border-top: 1px solid var(--background-modifier-border);
		font-size: var(--font-ui-smaller);
		color: var(--text-faint);
		font-variant-numeric: tabular-nums;
	}
</style>
