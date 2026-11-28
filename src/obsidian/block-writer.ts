import type { App, MarkdownView, TFile } from 'obsidian';
import { replaceBlockBody } from '../parser/block-edit';

function openEditor(app: App, path: string): MarkdownView['editor'] | null {
	for (const leaf of app.workspace.getLeavesOfType('markdown')) {
		const view = leaf.view as MarkdownView;
		if (view.file?.path === path) return view.editor;
	}
	return null;
}

export async function writeBlockBody(
	app: App,
	file: TFile,
	lineStart: number,
	lineEnd: number,
	body: string,
	expectedBody?: string,
): Promise<void> {
	const editor = openEditor(app, file.path);
	if (editor) {
		const current = editor.getValue();
		const next = replaceBlockBody(
			current,
			lineStart,
			lineEnd,
			body,
			expectedBody,
		);
		if (next !== current) editor.setValue(next);
		return;
	}
	await app.vault.process(file, (data) =>
		replaceBlockBody(data, lineStart, lineEnd, body, expectedBody),
	);
}
