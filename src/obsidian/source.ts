export interface SourceProvider {
	read(path: string): Promise<string>;
}

export interface ActiveSource {
	path: string;
	text: string;
}

export interface SourceProviderDeps {
	getActive(): ActiveSource | null;
	readDisk(path: string): Promise<string>;
}

export function createSourceProvider(
	deps: SourceProviderDeps,
): SourceProvider {
	return {
		async read(path: string): Promise<string> {
			const active = deps.getActive();
			if (active && active.path === path) return active.text;
			return deps.readDisk(path);
		},
	};
}
