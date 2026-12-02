import { Component, MarkdownRenderer, type App } from 'obsidian';
import { protectMath, restoreMath } from '../parser/math';

export class CardRenderer {
	constructor(private readonly app: App) {}

	async render(
		element: HTMLElement,
		markdown: string,
		sourcePath: string,
	): Promise<void> {
		element.empty();
		if (markdown.trim().length === 0) return;
		const component = new Component();
		component.load();
		try {
			await MarkdownRenderer.render(
				this.app,
				markdown,
				element,
				sourcePath,
				component,
			);
			// Do not call finishRenderMath() here. It flushes the MathJax
			// stylesheet, and its promise never settles when MathJax has not
			// loaded yet. MarkdownRenderer loads MathJax itself when the
			// content contains math, so waiting on it here only stalls callers
			// such as the cloze widget, which hides its content until the
			// render resolves.
		} finally {
			component.unload();
		}
	}

	async toHtml(markdown: string, sourcePath: string): Promise<string> {
		if (markdown.trim().length === 0) return '';
		const extracted = protectMath(markdown);
		const container = createDiv();
		await this.render(container, extracted.text, sourcePath);
		return restoreMath(container.innerHTML, extracted.math);
	}
}
