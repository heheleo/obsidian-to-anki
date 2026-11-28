import type { App, MarkdownView, TFile } from 'obsidian';
import {
	insertCardIdComments,
	type CardIdInsertion,
} from '../sync/uuid-insert';

function openEditor(
	app: App,
	path: string,
): MarkdownView['editor'] | null {
	for (const leaf of app.workspace.getLeavesOfType('markdown')) {
		const view = leaf.view as MarkdownView;
		if (view.file?.path === path) return view.editor;
	}
	return null;
}

export async function writeCardIds(
	app: App,
	file: TFile,
	insertions: CardIdInsertion[],
): Promise<void> {
	if (insertions.length === 0) return;

	const editor = openEditor(app, file.path);
	if (editor) {
		const current = editor.getValue();
		const next = insertCardIdComments(current, insertions);
		if (next !== current) editor.setValue(next);
		return;
	}

	await app.vault.process(file, (data) =>
		insertCardIdComments(data, insertions),
	);
}
