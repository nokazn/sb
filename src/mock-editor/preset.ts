import { matchesGlob } from "node:path";
import { getService } from "storybook/internal/core-server";
import type { Channel } from "./protocol.ts";
import { formatWithBiome } from "./server/format.ts";
import { createHandlers, serveChannel } from "./server/handler.ts";

export type MockEditorOptions = {
	/** Directories, relative to the project root, whose stories the editor may write. */
	readonly writableDirectories: readonly string[];
	/** Glob, relative to the project root, of the modules whose components the editor can place. */
	readonly components: string;
};

type Settings = MockEditorOptions & {
	readonly isComponentModule: (importPath: string) => boolean;
};

function settingsOf(options: Partial<MockEditorOptions>): Settings {
	const writableDirectories = (options.writableDirectories ?? ["mocks"]).map(
		(directory) => directory.replace(/^\.\//, "").replace(/\/+$/, ""),
	);
	const components = options.components ?? "src/**/*.tsx";
	return {
		writableDirectories,
		components,
		isComponentModule: (importPath) =>
			importPath.startsWith("./") &&
			!/\.stories\.[jt]sx?$/.test(importPath) &&
			matchesGlob(importPath.slice(2), components),
	};
}

export const experimental_serverChannel = async (
	channel: Channel,
	options: Partial<MockEditorOptions>,
) => {
	const projectRoot = process.cwd();
	const settings = settingsOf(options);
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
		}),
	);
	return channel;
};
