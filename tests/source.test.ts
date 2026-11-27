import { expect, test } from 'bun:test';
import { createSourceProvider } from '../src/obsidian/source';

test('uses the active buffer for the active file and disk elsewhere', async () => {
	const provider = createSourceProvider({
		getActive: () => ({ path: 'A.md', text: 'live' }),
		readDisk: async (path) => `disk:${path}`,
	});
	expect(await provider.read('A.md')).toBe('live');
	expect(await provider.read('B.md')).toBe('disk:B.md');
});
