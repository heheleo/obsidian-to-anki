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

async function hashNormalized(
	fields: Record<string, string>,
): Promise<Record<string, string>> {
	const entries = await Promise.all(
		Object.entries(fields).map(
			async ([name, value]) => [name, await sha256(value)] as const,
		),
	);
	return Object.fromEntries(entries);
}

export async function hashFields(
	fields: Record<string, string>,
): Promise<Record<string, string>> {
	return hashNormalized(normalizedFields(fields));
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

	const [hash, fieldHashes] = await Promise.all([
		sha256(canonical),
		hashNormalized(fields),
	]);
	return { hash, fieldHashes };
}
