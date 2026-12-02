<script lang="ts">
	import { Notice } from 'obsidian';
	import Icon from '../common/Icon.svelte';

	interface Props {
		title: string;
		message: string;
		endpoint: string;
		offline: boolean;
		onTestConnection: () => void;
		onClose: () => void;
	}

	let {
		title,
		message,
		endpoint,
		offline,
		onTestConnection,
		onClose,
	}: Props = $props();

	async function copyError(): Promise<void> {
		try {
			await navigator.clipboard.writeText(message);
			new Notice('Error details copied');
		} catch {
			new Notice(message, 10000);
		}
	}
</script>

<div class="anki-failure">
	<header class="anki-failure-hero">
		<div class="anki-failure-mark" aria-hidden="true">
			<Icon name={offline ? 'plug' : 'alert'} size={22} />
		</div>
		<div class="anki-failure-heading">
			<h2 class="anki-failure-title">
				{offline ? "Can't reach Anki" : title}
			</h2>
			<p class="anki-failure-subtitle">
				{offline
					? "AnkiConnect didn't answer. Nothing was changed in your notes or in Anki."
					: "The sync couldn't finish."}
			</p>
		</div>
	</header>

	<div class="anki-failure-body">
		{#if offline}
			<div class="anki-failure-step">
				<span class="anki-failure-step-n">1</span>
				<div>
					<strong>Open Anki on this computer</strong>
					<p>
						Leave Anki running during the sync.
					</p>
				</div>
			</div>
			<div class="anki-failure-step">
				<span class="anki-failure-step-n">2</span>
				<div>
					<strong>Check that AnkiConnect is installed</strong>
					<p>
						Open <b>Tools → Add-ons → AnkiConnect</b>, then restart
						Anki after installing.
					</p>
				</div>
			</div>
			<div class="anki-failure-step">
				<span class="anki-failure-step-n">3</span>
				<div>
					<strong>Match the endpoint</strong>
					<p>
						The plugin expects
						<code>{endpoint}</code>. Change it in settings if
						AnkiConnect uses another port.
					</p>
				</div>
			</div>

			<details class="anki-failure-details">
				<summary>Show connection details</summary>
				<pre>{message}</pre>
			</details>
		{:else}
			<p class="anki-failure-message">{message}</p>
		{/if}
	</div>

	<footer class="anki-failure-footer">
		<span class="anki-failure-foot-note">
			{offline
				? 'No cards were queued or written.'
				: 'The sync stopped before it could finish.'}
		</span>
		<div class="anki-failure-actions">
			<button
				type="button"
				class="anki-failure-btn is-quiet"
				onclick={() => void copyError()}
			>
				<Icon name="copy" size={13} />
				Copy error
			</button>
			{#if offline}
				<button
					type="button"
					class="anki-failure-btn mod-cta"
					onclick={() => onTestConnection()}
				>
					Test connection
				</button>
			{/if}
			<button
				type="button"
				class="anki-failure-btn"
				class:mod-cta={!offline}
				onclick={onClose}
			>
				Done
			</button>
		</div>
	</footer>
</div>

<style>
	.anki-failure {
		display: flex;
		flex-direction: column;
		max-height: min(78vh, 680px);
		min-height: 0;
		overflow-y: auto;
		color: var(--text-normal);
	}

	.anki-failure-hero {
		display: flex;
		align-items: flex-start;
		gap: 13px;
		padding: 18px 32px 18px 20px;
		border-bottom: 1px solid var(--background-modifier-border);
		flex: 0 0 auto;
	}

	.anki-failure-mark {
		width: 38px;
		height: 38px;
		border-radius: 11px;
		display: grid;
		place-items: center;
		flex: 0 0 auto;
		background: color-mix(in srgb, var(--color-red) 16%, transparent);
		color: var(--color-red);
	}

	.anki-failure-heading {
		min-width: 0;
		flex: 1;
	}

	.anki-failure-title {
		margin: 1px 0 3px;
		font-size: var(--font-ui-large);
		font-weight: var(--font-semibold);
		letter-spacing: -0.01em;
		line-height: 1.25;
	}

	.anki-failure-subtitle {
		margin: 0;
		font-size: var(--font-ui-small);
		color: var(--text-muted);
		line-height: 1.5;
		overflow-wrap: anywhere;
	}


	.anki-failure-body {
		display: flex;
		flex-direction: column;
		gap: 12px;
		padding: 16px 20px 18px;
		flex: 1 1 auto;
		min-height: 0;
		overflow-y: auto;
	}

	.anki-failure-step {
		display: flex;
		gap: 10px;
		align-items: flex-start;
	}

	.anki-failure-step-n {
		width: 19px;
		height: 19px;
		border-radius: 50%;
		display: grid;
		place-items: center;
		font-size: var(--font-ui-smaller);
		font-weight: var(--font-semibold);
		color: var(--text-muted);
		background: var(--background-modifier-border);
		flex: 0 0 auto;
		margin-top: 1px;
	}

	.anki-failure-step strong {
		display: block;
		font-size: var(--font-ui-small);
		font-weight: var(--font-medium);
	}

	.anki-failure-step p {
		margin: 1px 0 0;
		font-size: var(--font-ui-smaller);
		color: var(--text-muted);
		line-height: 1.5;
	}

	.anki-failure-step code {
		font-family: var(--font-monospace);
		font-size: var(--font-ui-smaller);
		background: var(--background-secondary);
		border: 1px solid var(--background-modifier-border);
		padding: 1px 4px;
		border-radius: 3px;
	}

	.anki-failure-details {
		border-top: 1px solid var(--background-modifier-border);
		padding-top: 10px;
	}

	.anki-failure-details summary {
		cursor: pointer;
		font-size: var(--font-ui-smaller);
		color: var(--text-faint);
	}

	.anki-failure-details summary:hover {
		color: var(--text-muted);
	}

	.anki-failure-details pre {
		margin: 8px 0 0;
		padding: 9px 10px;
		overflow: auto;
		background: var(--background-secondary);
		border: 1px solid var(--background-modifier-border);
		border-radius: var(--radius-s);
		font-family: var(--font-monospace);
		font-size: var(--font-ui-smaller);
		line-height: 1.5;
		color: var(--text-muted);
		white-space: pre-wrap;
	}

	.anki-failure-message {
		margin: 0;
		font-size: var(--font-ui-small);
		color: var(--text-muted);
		line-height: 1.55;
		white-space: pre-wrap;
		overflow-wrap: anywhere;
	}

	.anki-failure-footer {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 10px;
		padding: 10px 14px;
		border-top: 1px solid var(--background-modifier-border);
		flex: 0 0 auto;
	}

	.anki-failure-foot-note {
		font-size: var(--font-ui-smaller);
		color: var(--text-faint);
	}

	.anki-failure-actions {
		display: flex;
		align-items: center;
		gap: 6px;
		flex-wrap: wrap;
		justify-content: flex-end;
	}

	.anki-failure-btn {
		display: inline-flex;
		align-items: center;
		gap: 5px;
		padding: 4px 10px;
		font-size: var(--font-ui-smaller);
		border-radius: var(--radius-s);
		border: 1px solid var(--background-modifier-border);
		background: var(--background-primary);
		color: var(--text-normal);
		cursor: pointer;
	}

	.anki-failure-btn:hover {
		background: var(--background-modifier-hover);
	}

	.anki-failure-btn.is-quiet {
		border-color: transparent;
		background: transparent;
		color: var(--text-muted);
	}
</style>
