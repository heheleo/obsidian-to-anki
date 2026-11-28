import { expect, test } from 'bun:test';
import { hashCard, hashFields } from '../src/sync/hash';

const base = {
	model: 'Basic',
	deck: 'Default',
	tags: ['b', 'a'],
	fields: { Back: 'cat', Front: '猫' },
};

test('hash ignores object and tag order', async () => {
	expect(
		await hashCard({
			...base,
			tags: ['a', 'b'],
			fields: { Front: '猫', Back: 'cat' },
		}),
	).toEqual(await hashCard(base));
});

test('hash changes when a field changes', async () => {
	expect(
		await hashCard({ ...base, fields: { ...base.fields, Back: 'dog' } }),
	).not.toEqual(await hashCard(base));
});

test('field hashes ignore line endings and key order', async () => {
	expect(await hashFields({ B: 'x\r\ny', A: 'z' })).toEqual(
		await hashFields({ A: 'z', B: 'x\ny' }),
	);
});
