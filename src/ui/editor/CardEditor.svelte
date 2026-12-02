<script lang="ts">
	import { untrack } from 'svelte';
	import { Notice } from 'obsidian';
	import { compileCloze } from '../../parser/cloze';
	import type { NoteTypeKind } from '../../types';
	import { messageOf } from '../../utils/errors';
	import { parseClozeDisplay } from '../cloze-display';
	import {
		paintClozeTokens,
		setClozeRevealed,
		type PaintedCloze,
	} from '../cloze-dom';
	import { buildClozeMarkdown, type ClozeToken } from '../cloze-render';
	import Icon from '../common/Icon.svelte';
	import { isDirty, validateEditorValues } from './editor-model';

	interface Props {
		kind: NoteTypeKind;
		clozeField: string | null;
		fieldNames: string[];
		values: Record<string, string>;
		model: string;
		deck: string;
		file: string;
		preview: (element: HTMLElement, markdown: string) => Promise<void>;
		save: (values: Record<string, string>) => Promise<void>;
		onClose: () => void;
		forceClose: () => void;
	}

	let {
		kind,
		clozeField,
		fieldNames,
		values,
		model,
		deck,
		file,
		preview,
		save,
		onClose,
		forceClose,
	}: Props = $props();

	const initial: Record<string, string> = untrack(() => ({ ...values }));
	let current = $state<Record<string, string>>(
		untrack(() => ({ ...values })),
	);

	let layout = $state<'split' | 'focus'>('split');
	let activeField = $state(untrack(() => fieldNames[0] ?? ''));
	let previewSide = $state<'front' | 'back'>('front');
	let revealed = $state(false);
	let confirmDiscard = $state(false);
	let saving = $state(false);
	let saveError = $state('');
	let previewError = $state('');
	let previewEl = $state<HTMLElement | null>(null);
	let root = $state<HTMLElement | null>(null);
	let previewToken = 0;
	let previewTimer: number | null = null;
	let previewHost: HTMLElement | null = null;
	let previewTarget: HTMLElement | null = null;
	let previewSignature = '';
	let previewSpans: PaintedCloze[] = [];
	let previewRevealed = false;
	let previewDesiredRevealed = false;

	const firstField = $derived(fieldNames[0] ?? '');
	const clozeSource = $derived(clozeField ?? firstField);
	const backFieldNames = $derived(
		fieldNames.filter((name) => name !== firstField),
	);
	const clozeBackFieldNames = $derived(
		fieldNames.filter((name) => name !== clozeSource),
	);
	const dirty = $derived(isDirty(initial, current));
	const validation = $derived(
		validateEditorValues({
			kind,
			clozeField,
			fieldNames,
			values: current,
		}),
	);
	const valid = $derived(validation === null);
	const invalidField = $derived(kind === 'cloze' ? clozeSource : null);
	const canSave = $derived(dirty && valid && !saving);
	const previewContent = $derived(buildPreview());

	interface PreviewContent {
		markdown: string;
		tokens: Map<string, ClozeToken> | null;
		revealed: boolean;
	}

	$effect(() => {
		const element = root;
		if (!element) return;
		const observer = new ResizeObserver((entries) => {
			const entry = entries[0];
			const width = entry ? entry.contentRect.width : element.clientWidth;
			layout = width < 760 ? 'focus' : 'split';
		});
		observer.observe(element);
		return () => observer.disconnect();
	});

	$effect(() => {
		// Touch the rendered content so a new value or toggle reschedules.
		const content = previewContent;
		void content;
		if (!previewEl) return;
		schedulePreview();
		return () => {
			if (previewTimer !== null) {
				window.clearTimeout(previewTimer);
				previewTimer = null;
			}
		};
	});

	function labelledFields(names: string[]): string {
		return names
			.filter((name) => (current[name] ?? '').trim().length > 0)
			.map((name) => `**${name}**\n\n${current[name] ?? ''}`)
			.join('\n\n');
	}

	function buildPreview(): PreviewContent {
		// The pinned preview always shows the card front; switching focus tabs
		// only changes which field is being edited.
		if (kind === 'cloze') {
			if (layout === 'split' && previewSide === 'back') {
				return {
					markdown: labelledFields(clozeBackFieldNames),
					tokens: null,
					revealed,
				};
			}
			const compiled = compileCloze(current[clozeSource] ?? '');
			const { markdown, tokens } = buildClozeMarkdown(
				parseClozeDisplay(compiled.text),
				revealed,
			);
			return { markdown, tokens, revealed };
		}
		if (layout === 'split' && previewSide === 'back') {
			return {
				markdown: labelledFields(backFieldNames),
				tokens: null,
				revealed,
			};
		}
		return {
			markdown: current[firstField] ?? '',
			tokens: null,
			revealed,
		};
	}

	function signatureOf(content: PreviewContent): string {
		const tokens = content.tokens
			? JSON.stringify([...content.tokens])
			: '';
		return `${content.markdown}\u0000${tokens}`;
	}

	function schedulePreview(): void {
		if (previewTimer !== null) {
			window.clearTimeout(previewTimer);
			previewTimer = null;
		}
		if (signatureOf(previewContent) === previewSignature) {
			// A reveal toggle does not change the Markdown; skip the debounce.
			void renderPreview();
			return;
		}
		previewTimer = window.setTimeout(() => {
			previewTimer = null;
			void renderPreview();
		}, 120);
	}

	async function renderPreview(): Promise<void> {
		const host = previewEl;
		if (!host) return;
		const token = ++previewToken;
		const content = previewContent;
		previewError = '';

		if (previewHost !== host) {
			previewHost = host;
			previewTarget = null;
			previewSignature = '';
			previewSpans = [];
			previewRevealed = false;
			previewDesiredRevealed = false;
			host.empty();
		}

		const signature = signatureOf(content);
		const contentChanged =
			signature !== previewSignature || previewTarget === null;
		const desiredRevealed = content.tokens ? content.revealed : false;
		const revealChanged =
			content.tokens !== null &&
			desiredRevealed !== previewDesiredRevealed;
		previewDesiredRevealed = desiredRevealed;
		if (!contentChanged && !revealChanged) return;

		if (contentChanged) {
			host.empty();
			const target = document.createElement('div');
			target.className = 'anki-editor-preview-body';
			host.append(target);
			previewTarget = target;
			previewSpans = [];
			previewRevealed = false;
		}
		const target = previewTarget;
		if (!target) return;

		target.style.visibility = 'hidden';
		try {
			if (contentChanged) {
				await preview(target, content.markdown);
				if (token !== previewToken) return;
				if (content.tokens) {
					previewSpans = await paintClozeTokens(
						target,
						content.tokens,
						false,
						preview,
					);
					if (token !== previewToken) return;
				}
				previewSignature = signature;
			}
			if (content.tokens && desiredRevealed !== previewRevealed) {
				await setClozeRevealed(
					previewSpans,
					desiredRevealed,
					preview,
				);
				if (token !== previewToken) return;
				previewRevealed = desiredRevealed;
			}
		} catch (error) {
			if (token !== previewToken) return;
			target.empty();
			previewError = messageOf(error);
		} finally {
			if (token === previewToken) target.style.visibility = '';
		}
	}

	function updateField(name: string, value: string): void {
		current[name] = value;
		saveError = '';
	}

	function fieldDirty(name: string): boolean {
		return initial[name] !== current[name];
	}

	function fieldInvalid(name: string): boolean {
		return !valid && name === invalidField;
	}

	function charCount(value: string): string {
		return value.length === 1 ? '1 character' : `${value.length} characters`;
	}

	/**
	 * Handles every close request that must not discard edits silently. Returns
	 * `true` when the footer took over; `false` when the card is clean.
	 */
	export function requestClose(): boolean {
		if (saving) return true;
		if (!dirty) return false;
		saveError = '';
		confirmDiscard = true;
		return true;
	}

	function tryClose(): void {
		if (requestClose()) return;
		onClose();
	}

	function discard(): void {
		confirmDiscard = false;
		forceClose();
	}

	async function doSave(): Promise<void> {
		if (!canSave) return;
		saving = true;
		saveError = '';
		try {
			await save({ ...current });
			new Notice('Saved to note — sync when ready.');
			forceClose();
		} catch (error) {
			saveError = messageOf(error);
		} finally {
			saving = false;
		}
	}

	function handleKeyDown(event: KeyboardEvent): void {
		if (
			event.key === 'Enter' &&
			(event.metaKey || event.ctrlKey) &&
			!confirmDiscard &&
			canSave
		) {
			event.preventDefault();
			void doSave();
		}
	}
</script>

<svelte:window onkeydown={handleKeyDown} />

<div
	class="anki-editor"
	class:anki-editor-focus={layout === 'focus'}
	bind:this={root}
>
	<header class="anki-editor-header">
		<div class="anki-editor-heading">
			<Icon name="pencil" size={16} />
			<h2 class="anki-editor-title">Edit card</h2>
			{#if dirty}
				<span class="anki-editor-unsaved">Unsaved</span>
			{/if}
		</div>
		<div class="anki-editor-meta">
			<span>{model}</span>
			<span class="anki-editor-divider">/</span>
			<span>{deck}</span>
			<span class="anki-editor-file">
				<Icon name="file" size={12} />
				{file}
			</span>
		</div>
	</header>

	{#if layout === 'split'}
		<div class="anki-editor-split">
			<section class="anki-editor-fields">
				{#each fieldNames as name (name)}
					<label class="anki-editor-field">
						<span class="anki-editor-field-head">
							<span class="anki-editor-field-name">{name}</span>
							<span class="anki-editor-count">
								{charCount(current[name] ?? '')}
							</span>
						</span>
						<textarea
							class="anki-editor-input"
							class:anki-editor-invalid={fieldInvalid(name)}
							rows={name === firstField ? 6 : 3}
							value={current[name] ?? ''}
							oninput={(event) =>
								updateField(name, event.currentTarget.value)}
						></textarea>
						{#if fieldInvalid(name) && validation}
							<span class="anki-editor-validation" role="alert">
								{validation}
							</span>
						{/if}
					</label>
				{/each}
			</section>

			<section class="anki-editor-preview-panel">
				<div class="anki-editor-toolbar">
					<span class="anki-editor-preview-label">Card preview</span>
					<div class="anki-editor-segmented" role="group">
						<button
							type="button"
							class:is-active={previewSide === 'front'}
							onclick={() => (previewSide = 'front')}
						>
							Front
						</button>
						<button
							type="button"
							class:is-active={previewSide === 'back'}
							onclick={() => (previewSide = 'back')}
						>
							Back
						</button>
					</div>
					{#if kind === 'cloze'}
						<button
							type="button"
							class="anki-editor-reveal"
							onclick={() => (revealed = !revealed)}
						>
							<Icon name={revealed ? 'eye-off' : 'eye'} size={14} />
							{revealed ? 'Hide answers' : 'Show answers'}
						</button>
					{/if}
				</div>
				<div class="anki-editor-preview" bind:this={previewEl}></div>
				{#if !previewContent.markdown.trim()}
					<p class="anki-editor-empty">Nothing to preview yet.</p>
				{/if}
				{#if previewError}
					<p class="anki-editor-error" role="alert">
						Preview failed: {previewError}
					</p>
				{/if}
			</section>
		</div>
	{:else}
		<div class="anki-editor-tabs" role="tablist">
			{#each fieldNames as name (name)}
				<button
					type="button"
					role="tab"
					class="anki-editor-tab"
					class:is-active={activeField === name}
					aria-selected={activeField === name}
					onclick={() => (activeField = name)}
				>
					<span>{name}</span>
					{#if fieldInvalid(name)}
						<span class="anki-editor-dot is-error"></span>
					{:else if fieldDirty(name)}
						<span class="anki-editor-dot"></span>
					{/if}
				</button>
			{/each}
		</div>

		<div class="anki-editor-focus-field">
			<textarea
				class="anki-editor-input anki-editor-focus-input"
				class:anki-editor-invalid={fieldInvalid(activeField)}
				rows={10}
				value={current[activeField] ?? ''}
				oninput={(event) =>
					updateField(activeField, event.currentTarget.value)}
			></textarea>
			<div class="anki-editor-focus-meta">
				<span class="anki-editor-count">
					{charCount(current[activeField] ?? '')}
				</span>
				{#if fieldInvalid(activeField) && validation}
					<span class="anki-editor-validation" role="alert">
						{validation}
					</span>
				{/if}
			</div>
		</div>

		<section class="anki-editor-strip">
			<div class="anki-editor-strip-head">
				<span class="anki-editor-strip-label">Card preview</span>
				{#if kind === 'cloze'}
					<button
						type="button"
						class="anki-editor-reveal"
						onclick={() => (revealed = !revealed)}
					>
						<Icon name={revealed ? 'eye-off' : 'eye'} size={14} />
						{revealed ? 'Hide answers' : 'Show answers'}
					</button>
				{/if}
			</div>
			<div
				class="anki-editor-preview anki-editor-strip-preview"
				bind:this={previewEl}
			></div>
			{#if previewError}
				<p class="anki-editor-error" role="alert">
					Preview failed: {previewError}
				</p>
			{/if}
		</section>
	{/if}

	{#if saveError}
		<p class="anki-editor-error" role="alert">{saveError}</p>
	{/if}

	<footer class="anki-editor-footer">
		{#if confirmDiscard}
			<span class="anki-editor-warning">Discard changes?</span>
			<div class="anki-editor-actions">
				<button type="button" onclick={() => (confirmDiscard = false)}>
					Keep editing
				</button>
				<button type="button" class="mod-warning" onclick={discard}>
					Discard
				</button>
			</div>
		{:else}
			<div class="anki-editor-actions">
				<button type="button" onclick={tryClose} disabled={saving}>
					Cancel
				</button>
				<button
					type="button"
					class="mod-cta"
					disabled={!canSave}
					onclick={() => void doSave()}
				>
					{saving ? 'Saving…' : 'Save'}
				</button>
			</div>
		{/if}
	</footer>
</div>

<style>
	.anki-editor {
		display: flex;
		flex-direction: column;
		gap: 12px;
		height: min(70vh, 560px);
		min-height: 420px;
		color: var(--text-normal);
	}

	.anki-editor.anki-editor-focus {
		height: auto;
	}

	.anki-editor-header {
		display: flex;
		flex-direction: column;
		gap: 4px;
		padding-right: 32px;
	}

	.anki-editor-heading {
		display: flex;
		align-items: center;
		gap: 8px;
	}

	.anki-editor-title {
		margin: 0;
		font-size: var(--font-ui-large);
		font-weight: var(--font-semibold);
	}

	.anki-editor-unsaved {
		font-size: var(--font-ui-smaller);
		padding: 2px 8px;
		border-radius: 999px;
		background: var(--color-orange);
		color: var(--text-on-accent);
	}

	.anki-editor-meta {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 6px;
		font-size: var(--font-ui-smaller);
		color: var(--text-muted);
	}

	.anki-editor-divider {
		opacity: 0.6;
	}

	.anki-editor-file {
		display: inline-flex;
		align-items: center;
		gap: 4px;
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.anki-editor-split {
		display: flex;
		flex: 1;
		min-height: 0;
		gap: 16px;
	}

	.anki-editor-fields {
		display: flex;
		flex: 1 1 55%;
		flex-direction: column;
		gap: 10px;
		min-width: 0;
		overflow-y: auto;
		padding-right: 4px;
	}

	.anki-editor-field {
		display: flex;
		flex-direction: column;
		gap: 4px;
	}

	.anki-editor-field-head {
		display: flex;
		align-items: baseline;
		justify-content: space-between;
		gap: 8px;
	}

	.anki-editor-field-name {
		font-size: var(--font-ui-small);
		font-weight: var(--font-semibold);
		color: var(--text-normal);
	}

	.anki-editor-count {
		font-size: var(--font-ui-smaller);
		color: var(--text-faint);
	}

	.anki-editor-input {
		width: 100%;
		resize: vertical;
		font-family: var(--font-monospace);
		font-size: var(--font-ui-small);
		line-height: var(--line-height-normal);
		padding: 8px;
		border: 1px solid var(--background-modifier-border);
		border-radius: var(--radius-s);
		background: var(--background-primary);
		color: var(--text-normal);
	}

	.anki-editor-input:focus {
		border-color: var(--interactive-accent);
		outline: none;
	}

	.anki-editor-invalid {
		border-color: var(--text-error);
	}

	.anki-editor-validation {
		font-size: var(--font-ui-smaller);
		color: var(--text-error);
	}

	.anki-editor-preview-panel {
		display: flex;
		flex: 1 1 45%;
		flex-direction: column;
		gap: 8px;
		min-width: 0;
		padding-left: 16px;
		border-left: 1px solid var(--background-modifier-border);
	}

	.anki-editor-toolbar {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 8px;
		flex-wrap: wrap;
	}

	.anki-editor-segmented {
		display: inline-flex;
		border: 1px solid var(--background-modifier-border);
		border-radius: var(--radius-s);
		overflow: hidden;
	}

	.anki-editor-segmented button {
		border: none;
		border-radius: 0;
		padding: 4px 12px;
		background: var(--background-primary);
		color: var(--text-muted);
		font-size: var(--font-ui-smaller);
		cursor: pointer;
	}

	.anki-editor-segmented button.is-active {
		background: var(--interactive-accent);
		color: var(--text-on-accent);
	}

	.anki-editor-reveal {
		display: inline-flex;
		align-items: center;
		gap: 4px;
		font-size: var(--font-ui-smaller);
		color: var(--text-muted);
		background: transparent;
		border: none;
		cursor: pointer;
	}

	.anki-editor-preview {
		flex: 1;
		min-height: 0;
		overflow-y: auto;
		padding: 8px;
		border: 1px solid var(--background-modifier-border);
		border-radius: var(--radius-s);
		background: var(--background-secondary);
	}


	.anki-editor-empty {
		margin: 0;
		font-size: var(--font-ui-smaller);
		color: var(--text-faint);
	}

	.anki-editor-tabs {
		display: flex;
		gap: 4px;
		overflow-x: auto;
		border-bottom: 1px solid var(--background-modifier-border);
	}

	.anki-editor-tab {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		padding: 6px 10px;
		border: none;
		border-bottom: 2px solid transparent;
		border-radius: 0;
		background: transparent;
		color: var(--text-muted);
		font-size: var(--font-ui-small);
		cursor: pointer;
	}

	.anki-editor-tab.is-active {
		color: var(--text-normal);
		border-bottom-color: var(--interactive-accent);
	}

	.anki-editor-dot {
		width: 6px;
		height: 6px;
		border-radius: 50%;
		background: var(--interactive-accent);
	}

	.anki-editor-dot.is-error {
		background: var(--text-error);
	}

	.anki-editor-focus-field {
		display: flex;
		flex: 0 1 auto;
		flex-direction: column;
		gap: 4px;
		min-height: 0;
	}

	.anki-editor-focus-input {
		flex: none;
		height: 190px;
		min-height: 120px;
		max-height: 240px;
		resize: vertical;
	}

	.anki-editor-focus-meta {
		display: flex;
		align-items: baseline;
		justify-content: space-between;
		gap: 8px;
	}

	.anki-editor-strip {
		display: flex;
		flex-direction: column;
		gap: 6px;
		padding-top: 8px;
		border-top: 1px solid var(--background-modifier-border);
	}

	.anki-editor-strip-head {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 8px;
	}

	.anki-editor-strip-label {
		font-size: var(--font-ui-smaller);
		font-weight: var(--font-semibold);
		color: var(--text-muted);
	}

	.anki-editor-strip-preview {
		flex: none;
		max-height: 140px;
	}

	.anki-editor-error {
		margin: 0;
		font-size: var(--font-ui-small);
		color: var(--text-error);
	}

	.anki-editor :global(.anki-cloze-blank) {
		display: inline-block;
		min-width: 2.6em;
		padding: 0 4px;
		border-radius: 3px;
		border-bottom: 2px solid var(--interactive-accent);
		background: var(--background-modifier-border);
		color: var(--text-muted);
		line-height: 1.35;
	}

	.anki-editor :global(.anki-cloze-answer) {
		padding: 0 3px;
		border-radius: 3px;
		color: var(--color-green);
		background: color-mix(in srgb, var(--color-green) 14%, transparent);
	}

	.anki-editor-footer {
		display: flex;
		align-items: center;
		justify-content: flex-end;
		gap: 12px;
		padding-top: 8px;
		border-top: 1px solid var(--background-modifier-border);
	}

	.anki-editor-warning {
		margin-right: auto;
		font-size: var(--font-ui-small);
		color: var(--text-normal);
	}

	.anki-editor-actions {
		display: flex;
		gap: 8px;
	}
</style>
