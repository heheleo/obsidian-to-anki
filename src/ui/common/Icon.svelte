<script lang="ts">
	interface Props {
		name: string;
		size?: number;
	}

	let { name, size = 18 }: Props = $props();

	const ICONS: Record<string, string[]> = {
		check: ['M20 6 9 17l-5-5'],
		'check-circle': [
			'M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20Z',
			'm8.5 12.5 2.5 2.5 5-5',
		],
		alert: [
			'M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0Z',
			'M12 9v4',
			'M12 17h.01',
		],
		x: ['M18 6 6 18', 'm6 6 12 12'],
		refresh: [
			'M21 12a9 9 0 0 1-15.5 6.2L3 16',
			'M3 21v-5h5',
			'M3 12a9 9 0 0 1 15.5-6.2L21 8',
			'M21 3v5h-5',
		],
		pencil: ['M12 20h9', 'M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z'],
		external: [
			'M15 3h6v6',
			'M10 14 21 3',
			'M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6',
		],
		chevron: ['m9 18 6-6-6-6'],
		eye: [
			'M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7Z',
			'M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6Z',
		],
		'eye-off': [
			'M3 3l18 18',
			'M10.6 10.6a3 3 0 0 0 4.2 4.2',
			'M9.9 5.2A10.6 10.6 0 0 1 12 5c6.5 0 10 7 10 7a17 17 0 0 1-3.2 4.2',
			'M6.2 6.2C3.5 8 2 12 2 12s3.5 7 10 7a10.5 10.5 0 0 0 4.2-.9',
		],
		plug: [
			'M12 22v-5',
			'M9 8V2',
			'M15 8V2',
			'M18 8v5a4 4 0 0 1-4 4h-4a4 4 0 0 1-4-4V8Z',
		],
		clock: ['M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20Z', 'M12 6v6l4 2'],
		sun: [
			'M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8Z',
			'M12 2v2',
			'M12 20v2',
			'M4.9 4.9l1.4 1.4',
			'M17.7 17.7l1.4 1.4',
			'M2 12h2',
			'M20 12h2',
			'M4.9 19.1l1.4-1.4',
			'M17.7 6.3l1.4-1.4',
		],
		moon: ['M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8Z'],
		file: [
			'M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8Z',
			'M14 2v6h6',
		],
		copy: [
			'M8 8h12v12H8Z',
			'M4 16a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2',
		],
		'arrow-right': ['M5 12h14', 'm13 6 6 6-6 6'],
	};

	const paths = $derived(ICONS[name] ?? []);
</script>

<svg
	class="anki-icon"
	width={size}
	height={size}
	viewBox="0 0 24 24"
	fill="none"
	stroke="currentColor"
	stroke-width="1.9"
	stroke-linecap="round"
	stroke-linejoin="round"
	aria-hidden="true"
>
	{#each paths as path}
		<path d={path} />
	{/each}
</svg>
