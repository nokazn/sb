import { matchesGlob } from "node:path";
import { fileURLToPath } from "node:url";
import { getService } from "storybook/internal/core-server";
import type { Options, StoriesEntry } from "storybook/internal/types";
import type { InlineConfig, Plugin } from "vite";
import type { Channel } from "./protocol.ts";
import { formatWithBiome } from "./server/format.ts";
import { createHandlers, serveChannel } from "./server/handler.ts";
import { projectTailwind } from "./server/tailwind.ts";

export type MockEditorOptions = {
	/** Directories, relative to the project root, whose stories the editor may write. */
	readonly writableDirectories: readonly string[];
	/**
	 * Globs, relative to the project root, of the modules whose components the editor can place. A
	 * glob that starts with `!` excludes modules, such as tests. Story files are always excluded.
	 */
	readonly components: readonly string[];
	/**
	 * The file, relative to the project root, that Tailwind reads the theme from: the CSS entry for
	 * Tailwind 4, the config file for Tailwind 3. Without it, the editor offers no tokens and edits a
	 * `className` as a plain string.
	 */
	readonly tailwind?: string;
};

type Settings = MockEditorOptions & {
	readonly isComponentModule: (importPath: string) => boolean;
};

function settingsOf(options: Partial<MockEditorOptions>): Settings {
	const writableDirectories = (options.writableDirectories ?? ["mocks"]).map(
		(directory) => directory.replace(/^\.\//, "").replace(/\/+$/, ""),
	);
	const components = [
		...(options.components ?? ["src/**/*.tsx", "!**/*.test.tsx"]),
		"!**/*.stories.*",
	];
	const included = components.filter((glob) => !glob.startsWith("!"));
	const excluded = components
		.filter((glob) => glob.startsWith("!"))
		.map((glob) => glob.slice(1));
	return {
		writableDirectories,
		components,
		isComponentModule: (importPath) => {
			if (!importPath.startsWith("./")) return false;
			const path = importPath.slice(2);
			return (
				included.some((glob) => matchesGlob(path, glob)) &&
				!excluded.some((glob) => matchesGlob(path, glob))
			);
		},
	};
}

const entry = (path: string) => fileURLToPath(new URL(path, import.meta.url));

export const managerEntries = (entries: string[] = []) => [
	...entries,
	entry("./manager/register.tsx"),
];

export const stories = (entries: StoriesEntry[] = []) => [
	...entries,
	entry("./preview/board.stories.tsx"),
];

export const previewAnnotations = (entries: string[] = []) => [
	...entries,
	entry("./preview/annotations.tsx"),
];

const componentsModuleId = "virtual:mock-editor/components";

/**
 * The canvas loads component modules through this module, from the same globs as the catalog. The
 * glob is lazy: an eager one would run every matching module, an app's entry module included.
 */
function componentsPlugin(globs: readonly string[]): Plugin {
	const resolvedId = `\0${componentsModuleId}`;
	return {
		name: "mock-editor-components",
		resolveId: (id) => (id === componentsModuleId ? resolvedId : undefined),
		load: (id) =>
			id === resolvedId
				? `export const modules = import.meta.glob(${JSON.stringify(
						globs.map((glob) => (glob.startsWith("!") ? glob : `/${glob}`)),
					)});`
				: undefined,
	};
}

export const viteFinal = (
	config: InlineConfig,
	options: Partial<MockEditorOptions>,
): InlineConfig => ({
	...config,
	plugins: [
		...(config.plugins ?? []),
		componentsPlugin(settingsOf(options).components),
	],
});

export const experimental_serverChannel = async (
	channel: Channel,
	options: Partial<MockEditorOptions> & Pick<Options, "presets">,
) => {
	const projectRoot = process.cwd();
	const settings = settingsOf(options);
	const framework = await options.presets.apply("framework");
	serveChannel(
		channel,
		createHandlers({
			projectRoot,
			writableDirectories: settings.writableDirectories,
			isComponentModule: settings.isComponentModule,
			loadDocgen: () =>
				getService("core/docgen", {
					internal: true,
				}).queries.docgenForAllComponents.loaded(),
			format: (source, path) => formatWithBiome(source, path, projectRoot),
			storyTypesModule:
				typeof framework === "string" ? framework : framework.name,
			tailwind:
				options.tailwind === undefined
					? undefined
					: projectTailwind(projectRoot, options.tailwind),
		}),
	);
	return channel;
};
