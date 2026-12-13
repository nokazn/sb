import { existsSync } from "node:fs";
import { glob, readFile, realpath, writeFile } from "node:fs/promises";
import { join, resolve, sep } from "node:path";
import { nextBoardPosition } from "../board.ts";
import type { ElementNode, MockFile, Position, ProjectPath } from "../model.ts";
import {
	type CatalogComponent,
	type Channel,
	isStoryPath,
	isWritablePath,
	type Method,
	type Methods,
	type MockSource,
	type ResponseMessage,
	requestEvent,
	responseEvent,
	type ThemeTokens,
	type WriteMockResult,
} from "../protocol.ts";
import { elementFromCatalog, isContainer, matchNodeIds } from "../tree.ts";
import { catalogFromDocgen } from "./catalog.ts";
import {
	type CsfOptions,
	createMockSource,
	type MockSourceRead,
	moduleExtension,
	newMockExportName,
	readMock,
	readMockSource,
	writeMock,
	writePosition,
} from "./csf.ts";
import { parseRequest } from "./parse.ts";
import type { Tailwind } from "./tailwind.ts";

export type HandlerOptions = {
	readonly projectRoot: string;
	readonly writableDirectories: readonly string[];
	/** Whether the module at a {@link ProjectPath}, with its extension, holds placeable components. */
	readonly isComponentModule: (importPath: string) => boolean;
	/** The payloads of Storybook's `core/docgen` service. */
	readonly loadDocgen: () => Promise<unknown>;
	readonly format: (source: string, path: ProjectPath) => Promise<string>;
	/** The module new mocks import the `Meta` and `StoryObj` types from. */
	readonly storyTypesModule: string;
	/** The project's Tailwind, when the preset names its theme. */
	readonly tailwind: Tailwind | undefined;
};

/** The extensions an import without one may resolve to, in the order TypeScript tries them. */
const sourceExtensions = [".ts", ".tsx", ".js", ".jsx"];

export type Handlers = {
	readonly [M in Method]: (
		params: Methods[M]["params"],
	) => Promise<Methods[M]["result"]>;
};

export function createHandlers(options: HandlerOptions): Handlers {
	const csfOptions: CsfOptions = {
		componentModule: (importPath) =>
			moduleExtension.test(importPath)
				? options.isComponentModule(importPath)
					? importPath
					: undefined
				: [importPath, `${importPath}/index`]
						.flatMap((base) =>
							sourceExtensions.map((extension) => `${base}${extension}`),
						)
						.find(
							(candidate) =>
								options.isComponentModule(candidate) &&
								existsSync(resolve(options.projectRoot, candidate)),
						),
	};

	const locate = async (path: ProjectPath) => {
		const refuse = () =>
			new Error(
				`${path} is not a story file in ${options.writableDirectories.join(", ")}`,
			);
		if (!isWritablePath(path, options.writableDirectories)) throw refuse();
		const real = await realpath(resolve(options.projectRoot, path));
		const directories = await Promise.all(
			options.writableDirectories.map((directory) =>
				realpath(resolve(options.projectRoot, directory)).catch(
					() => undefined,
				),
			),
		);
		if (!directories.some((directory) => real.startsWith(`${directory}${sep}`)))
			throw refuse();
		return real;
	};

	/** The real path of a story file anywhere in the project, which the editor may only read. */
	const locateReadable = async (path: ProjectPath) => {
		const refuse = () =>
			new Error(`${path} is not a story file in the project`);
		if (!isStoryPath(path)) throw refuse();
		const [real, root] = await Promise.all([
			realpath(resolve(options.projectRoot, path)),
			realpath(options.projectRoot),
		]);
		if (!real.startsWith(`${root}${sep}`)) throw refuse();
		return real;
	};

	const loadCatalog = async () =>
		catalogFromDocgen(
			await options.loadDocgen(),
			options.projectRoot,
			options.isComponentModule,
		);

	const read = (source: string, path: ProjectPath) =>
		readMock(source, path, csfOptions);

	/** Write `next` over `current` unless the file changed on disk meanwhile. */
	const commit = async (
		location: string,
		path: ProjectPath,
		current: string,
		next: string,
	): Promise<WriteMockResult> => {
		if (next === current) return { kind: "saved", ...read(current, path) };
		const formatted = await options.format(next, path);
		if ((await readFile(location, "utf8")) !== current)
			return { kind: "conflict" };
		await writeFile(location, formatted);
		return { kind: "saved", ...read(formatted, path) };
	};

	const readSource = async (
		source: MockSource,
		components: readonly CatalogComponent[],
	): Promise<MockSourceRead> => {
		if (source.kind === "story")
			return readMockSource(
				await readFile(await locateReadable(source.path), "utf8"),
				source.path,
				source.exportName,
				csfOptions,
			);
		const component = componentNamed(components, source.component);
		if (!component)
			return {
				kind: "unsupported",
				reason: `${source.component} is not in the catalog`,
			};
		return isContainer(component)
			? { kind: "supported", root: elementFromCatalog(component, "root") }
			: {
					kind: "unsupported",
					reason: `${source.component} does not take elements as children`,
				};
	};

	/** The board positions of every story in the writable directories. */
	const boardPositions = async (): Promise<Position[]> => {
		const files: string[] = [];
		for await (const file of glob(
			options.writableDirectories.map(
				(directory) => `${directory}/**/*.stories.{tsx,jsx}`,
			),
			{ cwd: options.projectRoot },
		))
			files.push(file);
		const reads = await Promise.all(
			files.map(async (file) => {
				const path = `./${file.split(sep).join("/")}`;
				const source = await readFile(
					resolve(options.projectRoot, file),
					"utf8",
				);
				// A file that does not parse shows no frame on the board, so it has no place to keep clear.
				try {
					return read(source, path);
				} catch {
					return undefined;
				}
			}),
		);
		return reads.flatMap((result) =>
			result
				? [...result.file.stories, ...result.unsupported].map(
						(story) => story.board.position,
					)
				: [],
		);
	};

	return {
		catalog: async () => ({
			components: await loadCatalog(),
			writableDirectories: options.writableDirectories,
			theme: await themeTokens(options.tailwind),
		}),

		readMock: async ({ path }) =>
			read(await readFile(await locate(path), "utf8"), path),

		writeMock: async ({ file }) => {
			const location = await locate(file.path);
			const current = await readFile(location, "utf8");
			const written = writeMock(current, file, csfOptions);
			if (written.kind === "conflict") return { kind: "conflict" };
			assertWritten(file, read(written.source, file.path).file);
			return commit(location, file.path, current, written.source);
		},

		moveStory: async (move) => {
			const location = await locate(move.path);
			const current = await readFile(location, "utf8");
			const written = writePosition(current, move);
			if (written.kind === "conflict") return { kind: "conflict" };
			return commit(location, move.path, current, written.source);
		},

		checkMockSource: async ({ source }) => {
			const components = await loadCatalog();
			const result = await readSource(source, components);
			return result.kind === "supported"
				? {
						kind: "supported",
						containerRequired: !isContainer(
							componentNamed(components, result.root.component),
						),
					}
				: result;
		},

		createMock: async ({ name, source }) => {
			const [directory] = options.writableDirectories;
			if (directory === undefined)
				throw new Error("no writable directory is configured");
			const path = `./${directory}/${name}.stories.tsx`;
			const location = join(
				await realpath(resolve(options.projectRoot, directory)),
				`${name}.stories.tsx`,
			);
			if (existsSync(location)) throw new Error(`${path} already exists`);
			const components = await loadCatalog();
			const copied = await readSource(source, components);
			if (copied.kind === "unsupported") throw new Error(copied.reason);
			const root = mockRoot(
				copied.root,
				source.kind === "story" ? source.container : undefined,
				components,
			);
			const code = createMockSource(
				{
					path,
					name,
					root,
					position: nextBoardPosition(await boardPositions()),
					typesModule: options.storyTypesModule,
				},
				csfOptions,
			);
			const [story] = read(code, path).file.stories;
			if (!story || !matchNodeIds(root, story.root))
				throw new Error(
					`${path}: the new code does not read back as the copied tree, so nothing was created`,
				);
			await writeFile(location, await options.format(code, path), {
				flag: "wx",
			});
			return { path, exportName: newMockExportName };
		},

		classCss: async ({ classes }) => {
			if (!options.tailwind)
				throw new Error(
					"no Tailwind theme is configured: set the tailwind option of the mock editor preset",
				);
			return { css: await options.tailwind.classCss(classes) };
		},
	};
}

/** A theme that fails to load costs the style fields, not the palette. */
async function themeTokens(
	tailwind: Tailwind | undefined,
): Promise<ThemeTokens> {
	if (!tailwind) return { kind: "none" };
	try {
		return { kind: "loaded", tokens: await tailwind.tokens() };
	} catch (error) {
		return {
			kind: "failed",
			message: error instanceof Error ? error.message : String(error),
		};
	}
}

const componentNamed = (
	components: readonly CatalogComponent[],
	name: string,
) => components.find((component) => component.name === name);

/** The root of a new mock: the copy itself when it is a container, or `container` holding the copy. */
function mockRoot(
	copied: ElementNode,
	container: string | undefined,
	components: readonly CatalogComponent[],
): ElementNode {
	if (isContainer(componentNamed(components, copied.component))) {
		if (container !== undefined)
			throw new Error(
				`${copied.component} already takes elements as children, so the copy takes no container`,
			);
		return copied;
	}
	if (container === undefined)
		throw new Error(
			`${copied.component} does not take elements as children, so the copy needs a container`,
		);
	const wrapper = componentNamed(components, container);
	if (!wrapper || !isContainer(wrapper))
		throw new Error(`${container} is not a container in the catalog`);
	return { ...elementFromCatalog(wrapper, "root"), children: [copied] };
}

/** Refuse to save code that would read back as another tree than the one the editor shows. */
function assertWritten(requested: MockFile, written: MockFile) {
	for (const story of requested.stories) {
		const saved = written.stories.find(
			(candidate) => candidate.exportName === story.exportName,
		);
		if (!saved || !matchNodeIds(story.root, saved.root))
			throw new Error(
				`${story.exportName}: the written code does not read back as the edited tree, so nothing was saved`,
			);
	}
}

export function serveChannel(channel: Channel, handlers: Handlers) {
	const respond = (response: ResponseMessage) =>
		channel.emit(responseEvent, response);
	channel.on(requestEvent, async (message: unknown) => {
		const id =
			typeof message === "object" && message !== null && "id" in message
				? String(message.id)
				: undefined;
		if (id === undefined) return;
		try {
			const result = await dispatch(handlers, parseRequest(message));
			respond({ id, ok: true, result: JSON.stringify(result) });
		} catch (error) {
			respond({
				id,
				ok: false,
				error: error instanceof Error ? error.message : String(error),
			});
		}
	});
}

function dispatch(
	handlers: Handlers,
	request: ReturnType<typeof parseRequest>,
): Promise<unknown> {
	switch (request.method) {
		case "catalog":
			return handlers.catalog(request.params);
		case "readMock":
			return handlers.readMock(request.params);
		case "writeMock":
			return handlers.writeMock(request.params);
		case "moveStory":
			return handlers.moveStory(request.params);
		case "checkMockSource":
			return handlers.checkMockSource(request.params);
		case "createMock":
			return handlers.createMock(request.params);
		case "classCss":
			return handlers.classCss(request.params);
	}
}
