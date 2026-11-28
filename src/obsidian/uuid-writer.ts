import { MarkdownView, type App, type TFile } from 'obsidian';
import {
	insertCardIdComments,
	type CardIdInsertion,
} from '../sync/uuid-insert';

export async function writeCardIds(
	app: App,
	file: TFile,
	insertions: CardIdInsertion[],
): Promise<void> {
	if (insertions.length === 0) return;

	const view = app.workspace.getActiveViewOfType(MarkdownView);
	if (view?.file?.path === file.path) {
		const editor = view.editor;
		const current = editor.getValue();
		const next = insertCardIdComments(current, insertions);
		if (next !== current) editor.setValue(next);
		return;
	}

	await app.vault.process(file, (data) =>
		insertCardIdComments(data, insertions),
	);
}
