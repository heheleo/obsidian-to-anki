import type { CardDraft } from '../types';

export interface CardHashes {
	hash: string;
	fieldHashes: Record<string, string>;
}

const encoder = new TextEncoder();

async function sha256(value: string): Promise<string> {
	const digest = await crypto.subtle.digest('SHA-256', encoder.encode(value));
	return Array.from(new Uint8Array(digest))
		.map((byte) => byte.toString(16).padStart(2, '0'))
		.join('');
}

function normalizeText(value: string): string {
	return value.replace(/\r\n?/g, '\n');
}

function normalizedFields(
	fields: Record<string, string>,
): Record<string, string> {
	const result: Record<string, string> = {};
	for (const key of Object.keys(fields).sort()) {
		result[key] = normalizeText(fields[key] ?? '');
	}
	return result;
}

export async function hashFields(
	fields: Record<string, string>,
): Promise<Record<string, string>> {
	const normalized = normalizedFields(fields);
	const hashes: Record<string, string> = {};
	for (const [name, value] of Object.entries(normalized)) {
		hashes[name] = await sha256(value);
	}
	return hashes;
}

export async function hashCard(card: CardDraft): Promise<CardHashes> {
	const tags = Array.from(
		new Set(
			(card.tags ?? []).map((tag) => tag.trim()).filter((tag) => tag.length > 0),
		),
	).sort();
	const fields = normalizedFields(card.fields);
	const canonical = JSON.stringify({
		model: card.model,
		deck: card.deck,
		tags,
		fields,
	});

	return { hash: await sha256(canonical), fieldHashes: await hashFields(fields) };
}
