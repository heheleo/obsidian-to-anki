<script lang="ts">
	import { Notice } from 'obsidian';
	import type {
		ReportCard,
		ReportDetail,
		ReportGroup,
		ReportModel,
	} from '../../sync/report-view';
	import Icon from '../common/Icon.svelte';

	interface Props {
		model: ReportModel;
		onRetry: (ids: string[]) => void;
		onRetryCard: (cardId: string) => void;
		onEditCard: (cardId: string) => void;
		onOpenInAnki: (cardId: string) => void;
		onOpenNote: (path: string) => void;
		onTestConnection: () => void;
		onClose: () => void;
	}

	let {
		model,
		onRetry,
		onRetryCard,
		onEditCard,
		onOpenInAnki,
		onOpenNote,
		onTestConnection,
		onClose,
	}: Props = $props();

	let tab = $state<'attention' | 'details'>('attention');
	let showDetails = $state(false);

	const DETAIL_LABELS: Record<ReportDetail['action'], string> = {
		created: 'Created',
		updated: 'Updated',
		skipped: 'Unchanged',
		failed: 'Failed',
		needsReview: 'Needs review',
	};

	const DETAIL_ICONS: Record<ReportDetail['action'], string> = {
		created: 'check',
		updated: 'check',
		skipped: 'check',
		failed: 'alert',
		needsReview: 'clock',
	};

	const GROUP_ICONS: Record<string, string> = {
		connection: 'plug',
		validation: 'alert',
		conflict: 'alert',
		modelChange: 'alert',
		unsupported: 'plug',
		needsReview: 'clock',
		ambiguous: 'alert',
	};

	const GROUP_BADGES: Record<string, string> = {
		connection: 'Connection',
		validation: 'Validation',
		conflict: 'Conflict',
		modelChange: 'Note type',
		unsupported: 'Capability',
		needsReview: 'Needs review',
		ambiguous: 'Ambiguous',
	};

	function durationLabel(ms: number): string {
		if (ms < 1000) return 'under a second';
		return `${(ms / 1000).toFixed(1)}s`;
	}

	function summaryText(): string {
		const stats = model.stats
			.map((stat) => `${stat.label}: ${stat.value}`)
			.join(' · ');
		const groups = model.groups.map(
			(group) => `${group.title} (${group.cards.length})`,
		);
		return [model.headline, model.subtitle, stats, ...groups].join('\n');
	}

	async function copySummary(): Promise<void> {
		const text = summaryText();
		try {
			await navigator.clipboard.writeText(text);
			new Notice('Summary copied to clipboard');
		} catch {
			new Notice(text, 8000);
		}
	}

	function firstCard(group: ReportGroup): ReportCard | null {
		return group.cards[0] ?? null;
	}

	function retryIdsOf(group: ReportGroup): string[] {
		return group.cards
			.map((card) => card.cardId)
			.filter((cardId) => cardId !== '');
	}

	function notePathOf(group: ReportGroup): string {
		return group.file ?? group.cards[0]?.file ?? '';
	}

	function groupIcon(group: ReportGroup): string {
		return GROUP_ICONS[group.id] ?? 'alert';
	}

	function groupBadge(group: ReportGroup): string {
		return GROUP_BADGES[group.id] ?? 'Issue';
	}
</script>

{#snippet detailList()}
	<div class="anki-report-details">
		{#each model.details as detail, index (`${detail.cardId}-${detail.action}-${index}`)}
			<div class="anki-report-detail">
				<span
					class="anki-report-detail-icon"
					class:is-error={detail.action === 'failed'}
					class:is-warning={detail.action === 'needsReview'}
				>
					<Icon name={DETAIL_ICONS[detail.action]} size={14} />
				</span>
				<span class="anki-report-detail-name">{detail.preview}</span>
				<span class="anki-report-detail-kind">
					{DETAIL_LABELS[detail.action]}
				</span>
				{#if detail.file}
					<span class="anki-report-detail-file">{detail.file}</span>
				{/if}
			</div>
		{/each}
		{#if model.details.length === 0}
			<p class="anki-report-empty">No card outcomes were recorded.</p>
		{/if}
		{#if model.detailTotal > model.details.length}
			<p class="anki-report-more">
				and {model.detailTotal - model.details.length} more
			</p>
		{/if}
	</div>
{/snippet}

<div class="anki-report">
	<header
		class="anki-report-hero"
		class:is-warn={model.state === 'attention'}
	>
		<div class="anki-report-mark" aria-hidden="true">
			<Icon
				name={model.state === 'attention' ? 'alert' : 'check-circle'}
				size={22}
			/>
		</div>
		<div class="anki-report-heading">
			<h2 class="anki-report-title">{model.headline}</h2>
			<p class="anki-report-subtitle">{model.subtitle}</p>
		</div>
	</header>

	<div class="anki-report-stats">
		{#each model.stats as stat (stat.label)}
			<div
				class="anki-report-stat"
				class:is-bad={stat.tone === 'bad'}
				class:is-zero={stat.value === 0}
			>
				<span>{stat.label}</span>
				<strong>{stat.value}</strong>
			</div>
		{/each}
	</div>

	{#if model.state === 'clean'}
		<div class="anki-report-note">
			<Icon name="check" size={14} />
			<p>
				The next sync only pushes cards you change. Notes stay the
				source of truth.
			</p>
		</div>
		{#if showDetails}
			{@render detailList()}
		{/if}
	{:else}
		<div class="anki-report-tabs" role="tablist">
			<button
				type="button"
				role="tab"
				class="anki-report-tab"
				class:is-active={tab === 'attention'}
				aria-selected={tab === 'attention'}
				onclick={() => (tab = 'attention')}
			>
				Needs attention
				<span class="anki-report-count is-bad">{model.attentionCount}</span>
			</button>
			<button
				type="button"
				role="tab"
				class="anki-report-tab"
				class:is-active={tab === 'details'}
				aria-selected={tab === 'details'}
				onclick={() => (tab = 'details')}
			>
				Details
				<span class="anki-report-count">{model.detailTotal}</span>
			</button>
		</div>

		{#if tab === 'attention'}
			<div class="anki-report-issues">
				{#each model.groups as group (group.id)}
					<article class="anki-report-group">
						<div
							class="anki-report-group-mark"
							class:is-warn={group.tone === 'warning'}
							aria-hidden="true"
						>
							<Icon name={groupIcon(group)} size={16} />
						</div>
						<div class="anki-report-group-main">
							<div class="anki-report-group-top">
								<h3>{group.title}</h3>
								<span class="anki-report-kind">{groupBadge(group)}</span>
							</div>
							<p class="anki-report-group-detail">{group.detail}</p>

							{#each group.cards.slice(0, 3) as card, index (`${group.id}-${index}`)}
								<div class="anki-report-card">
									<span class="anki-report-card-preview">{card.preview}</span>
									{#if card.file}
										<span class="anki-report-card-file">{card.file}</span>
									{/if}
								</div>
							{/each}

							{#if group.cards.length > 3}
								<p class="anki-report-group-more">
									and {group.cards.length - 3} more
								</p>
							{/if}

							<div class="anki-report-group-actions">
								{#each group.actions as action (action)}
									{#if action === 'retry'}
										<button
											type="button"
											class="anki-report-btn"
											disabled={retryIdsOf(group).length === 0}
											onclick={() => onRetry(retryIdsOf(group))}
										>
											<Icon name="refresh" size={13} />
											Retry
										</button>
									{:else if action === 'retryAnyway'}
										<button
											type="button"
											class="anki-report-btn mod-warning"
											disabled={!firstCard(group)?.cardId}
											onclick={() => {
												const card = firstCard(group);
												if (card?.cardId) onRetryCard(card.cardId);
											}}
										>
											<Icon name="refresh" size={13} />
											Retry anyway
										</button>
									{:else if action === 'editCard'}
										<button
											type="button"
											class="anki-report-btn"
											disabled={!firstCard(group)?.cardId}
											onclick={() => {
												const card = firstCard(group);
												if (card?.cardId) onEditCard(card.cardId);
											}}
										>
											<Icon name="pencil" size={13} />
											Edit card
										</button>
									{:else if action === 'openInAnki'}
										<button
											type="button"
											class="anki-report-btn"
											disabled={!firstCard(group)?.noteId}
											onclick={() => {
												const card = firstCard(group);
												if (card?.noteId) onOpenInAnki(card.cardId);
											}}
										>
											<Icon name="external" size={13} />
											{group.id === 'needsReview' ? 'Check in Anki' : 'Open Anki'}
										</button>
									{:else if action === 'openNote'}
										<button
											type="button"
											class="anki-report-btn"
											disabled={notePathOf(group) === ''}
											onclick={() => {
												const path = notePathOf(group);
												if (path) onOpenNote(path);
											}}
										>
											<Icon name="file" size={13} />
											Open note
										</button>
									{/if}
								{/each}
								{#if group.id === 'connection'}
									<button
										type="button"
										class="anki-report-btn is-quiet"
										onclick={() => onTestConnection()}
									>
										Test connection
									</button>
								{/if}
							</div>
						</div>
					</article>
				{/each}
			</div>
		{:else}
			{@render detailList()}
		{/if}
	{/if}

	<footer class="anki-report-footer">
		<span class="anki-report-foot-note">
			Finished in {durationLabel(model.durationMs)}
		</span>
		<div class="anki-report-actions">
			{#if model.state === 'clean' && model.detailTotal > 0}
				<button
					type="button"
					class="anki-report-btn is-quiet"
					onclick={() => (showDetails = !showDetails)}
				>
					{showDetails ? 'Hide details' : 'Show details'}
				</button>
			{/if}
			<button
				type="button"
				class="anki-report-btn is-quiet"
				onclick={() => void copySummary()}
			>
				<Icon name="copy" size={13} />
				Copy summary
			</button>
			{#if model.retryCount > 0}
				<button
					type="button"
					class="anki-report-btn mod-cta"
					disabled={model.retryIds.length === 0}
					onclick={() => onRetry(model.retryIds)}
				>
					<Icon name="refresh" size={13} />
					Retry {model.retryCount} failed
				</button>
			{/if}
			<button
				type="button"
				class="anki-report-btn"
				class:mod-cta={model.retryCount === 0}
				onclick={onClose}
			>
				Done
			</button>
		</div>
	</footer>
</div>

<style>
	.anki-report {
		display: flex;
		flex-direction: column;
		max-height: min(78vh, 760px);
		min-height: 0;
		color: var(--text-normal);
	}

	.anki-report-hero {
		display: flex;
		align-items: flex-start;
		gap: 13px;
		padding: 18px 32px 18px 20px;
		border-bottom: 1px solid var(--background-modifier-border);
		flex: 0 0 auto;
	}

	.anki-report-mark {
		width: 38px;
		height: 38px;
		border-radius: 11px;
		display: grid;
		place-items: center;
		flex: 0 0 auto;
		background: color-mix(in srgb, var(--color-green) 16%, transparent);
		color: var(--color-green);
	}

	.anki-report-hero.is-warn .anki-report-mark {
		background: color-mix(in srgb, var(--color-orange) 18%, transparent);
		color: var(--color-orange);
	}

	.anki-report-heading {
		min-width: 0;
		flex: 1;
	}

	.anki-report-title {
		margin: 1px 0 3px;
		font-size: var(--font-ui-large);
		font-weight: var(--font-semibold);
		letter-spacing: -0.01em;
		line-height: 1.25;
	}

	.anki-report-subtitle {
		margin: 0;
		font-size: var(--font-ui-small);
		color: var(--text-muted);
		line-height: 1.5;
	}


	.anki-report-stats {
		display: grid;
		grid-template-columns: repeat(4, 1fr);
		gap: 1px;
		background: var(--background-modifier-border);
		border-bottom: 1px solid var(--background-modifier-border);
		flex: 0 0 auto;
	}

	.anki-report-stat {
		padding: 11px 15px 12px;
		background: var(--background-primary);
	}

	.anki-report-stat span {
		display: block;
		font-size: var(--font-ui-smaller);
		font-weight: var(--font-semibold);
		letter-spacing: 0.06em;
		text-transform: uppercase;
		color: var(--text-faint);
	}

	.anki-report-stat strong {
		display: block;
		margin-top: 1px;
		font-size: 20px;
		font-weight: var(--font-semibold);
		letter-spacing: -0.02em;
		font-variant-numeric: tabular-nums;
	}

	.anki-report-stat.is-bad strong {
		color: var(--color-red);
	}

	.anki-report-stat.is-zero strong {
		color: var(--text-faint);
	}

	.anki-report-note {
		display: flex;
		align-items: flex-start;
		gap: 7px;
		padding: 11px 20px;
		font-size: var(--font-ui-small);
		color: var(--text-muted);
		border-bottom: 1px solid var(--background-modifier-border);
		flex: 0 0 auto;
	}

	.anki-report-note :global(svg) {
		color: var(--color-green);
		margin-top: 2px;
	}

	.anki-report-note p {
		margin: 0;
		line-height: 1.5;
	}

	.anki-report-tabs {
		display: flex;
		gap: 2px;
		padding: 8px 12px 0;
		border-bottom: 1px solid var(--background-modifier-border);
		background: var(--background-primary);
		flex: 0 0 auto;
	}

	.anki-report-tab {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		padding: 6px 9px 8px;
		border: 0;
		border-bottom: 2px solid transparent;
		border-radius: 0;
		background: transparent;
		color: var(--text-faint);
		font-size: var(--font-ui-small);
		font-weight: var(--font-medium);
		cursor: pointer;
	}

	.anki-report-tab:hover {
		color: var(--text-muted);
	}

	.anki-report-tab.is-active {
		color: var(--text-normal);
		border-bottom-color: var(--interactive-accent);
	}

	.anki-report-count {
		font-size: var(--font-ui-smaller);
		font-weight: var(--font-semibold);
		background: var(--background-modifier-border);
		color: var(--text-muted);
		padding: 0 5px;
		border-radius: 999px;
		line-height: 1.6;
	}

	.anki-report-count.is-bad {
		background: color-mix(in srgb, var(--color-red) 16%, transparent);
		color: var(--color-red);
	}

	.anki-report-issues {
		display: flex;
		flex-direction: column;
		gap: 8px;
		padding: 12px;
		background: var(--background-secondary);
		overflow-y: auto;
		min-height: 0;
		flex: 1;
	}

	.anki-report-group {
		display: flex;
		gap: 10px;
		padding: 11px 12px;
		background: var(--background-primary);
		border: 1px solid var(--background-modifier-border);
		border-radius: var(--radius-m);
	}

	.anki-report-group-mark {
		width: 25px;
		height: 25px;
		border-radius: 7px;
		display: grid;
		place-items: center;
		flex: 0 0 auto;
		color: var(--color-red);
		background: color-mix(in srgb, var(--color-red) 14%, transparent);
	}

	.anki-report-group-mark.is-warn {
		color: var(--color-orange);
		background: color-mix(in srgb, var(--color-orange) 16%, transparent);
	}

	.anki-report-group-main {
		min-width: 0;
		flex: 1;
	}

	.anki-report-group-top {
		display: flex;
		align-items: center;
		gap: 7px;
		flex-wrap: wrap;
	}

	.anki-report-group-top h3 {
		margin: 0;
		font-size: var(--font-ui-small);
		font-weight: var(--font-semibold);
	}

	.anki-report-kind {
		font-size: 9px;
		font-weight: var(--font-semibold);
		letter-spacing: 0.06em;
		text-transform: uppercase;
		color: var(--text-faint);
		border: 1px solid var(--background-modifier-border);
		padding: 0 5px;
		border-radius: 3px;
		line-height: 1.7;
	}

	.anki-report-group-detail {
		margin: 2px 0 7px;
		font-size: var(--font-ui-smaller);
		color: var(--text-muted);
		line-height: 1.5;
	}

	.anki-report-card {
		display: flex;
		align-items: baseline;
		justify-content: space-between;
		gap: 10px;
		margin-bottom: 8px;
		padding-left: 8px;
		border-left: 2px solid var(--background-modifier-border);
		font-size: var(--font-ui-smaller);
		color: var(--text-muted);
	}

	.anki-report-card-preview {
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.anki-report-card-file {
		color: var(--text-faint);
		font-size: var(--font-ui-smaller);
		white-space: nowrap;
	}

	.anki-report-group-more {
		margin: 0 0 8px;
		font-size: var(--font-ui-smaller);
		color: var(--text-faint);
	}

	.anki-report-group-actions {
		display: flex;
		align-items: center;
		gap: 5px;
		flex-wrap: wrap;
	}

	.anki-report-btn {
		display: inline-flex;
		align-items: center;
		gap: 5px;
		padding: 3px 9px;
		font-size: var(--font-ui-smaller);
		border-radius: var(--radius-s);
		border: 1px solid var(--background-modifier-border);
		background: var(--background-primary);
		color: var(--text-normal);
		cursor: pointer;
	}

	.anki-report-btn:hover:not(:disabled) {
		background: var(--background-modifier-hover);
	}

	.anki-report-btn:disabled {
		opacity: 0.5;
		cursor: not-allowed;
	}

	.anki-report-btn.is-quiet {
		border-color: transparent;
		background: transparent;
		color: var(--text-muted);
	}

	.anki-report-btn.mod-warning {
		border-color: transparent;
		background: color-mix(in srgb, var(--color-red) 14%, transparent);
		color: var(--color-red);
	}

	.anki-report-details {
		overflow-y: auto;
		min-height: 0;
		flex: 1;
		background: var(--background-secondary);
	}

	.anki-report-detail {
		display: flex;
		align-items: center;
		gap: 9px;
		padding: 8px 14px;
		border-bottom: 1px solid var(--background-modifier-border);
		font-size: var(--font-ui-smaller);
	}

	.anki-report-detail-icon {
		display: inline-flex;
		color: var(--color-green);
	}

	.anki-report-detail-icon.is-error {
		color: var(--color-red);
	}

	.anki-report-detail-icon.is-warning {
		color: var(--color-orange);
	}

	.anki-report-detail-name {
		flex: 1;
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.anki-report-detail-kind {
		font-size: 9px;
		font-weight: var(--font-semibold);
		text-transform: uppercase;
		letter-spacing: 0.06em;
		color: var(--text-faint);
		background: var(--background-primary);
		border: 1px solid var(--background-modifier-border);
		padding: 0 5px;
		border-radius: 3px;
	}

	.anki-report-detail-file {
		font-size: var(--font-ui-smaller);
		color: var(--text-faint);
		white-space: nowrap;
	}

	.anki-report-empty,
	.anki-report-more {
		margin: 0;
		padding: 9px 14px;
		font-size: var(--font-ui-smaller);
		color: var(--text-faint);
	}

	.anki-report-footer {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 10px;
		padding: 10px 14px;
		border-top: 1px solid var(--background-modifier-border);
		flex: 0 0 auto;
	}

	.anki-report-foot-note {
		font-size: var(--font-ui-smaller);
		color: var(--text-faint);
		font-variant-numeric: tabular-nums;
	}

	.anki-report-actions {
		display: flex;
		align-items: center;
		gap: 6px;
		flex-wrap: wrap;
		justify-content: flex-end;
	}
</style>
