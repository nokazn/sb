import { existsSync } from "node:fs";
import { readFile, realpath, writeFile } from "node:fs/promises";
import { resolve, sep } from "node:path";
import type { MockFile, ProjectPath } from "../model.ts";
import {
	type Channel,
	isWritablePath,
	type Method,
	type Methods,
	type ResponseMessage,
	requestEvent,
	responseEvent,
} from "../protocol.ts";
import { matchNodeIds } from "../tree.ts";
import { catalogFromDocgen } from "./catalog.ts";
import {
	type CsfOptions,
	moduleExtension,
	readMock,
	writeMock,
} from "./csf.ts";
import { parseRequest } from "./parse.ts";

export type HandlerOptions = {
	readonly projectRoot: string;
	readonly writableDirectories: readonly string[];
	/** Whether the module at a {@link ProjectPath}, with its extension, holds placeable components. */
	readonly isComponentModule: (importPath: string) => boolean;
	/** The payloads of Storybook's `core/docgen` service. */
	readonly loadDocgen: () => Promise<unknown>;
	readonly format: (source: string, path: ProjectPath) => Promise<string>;
};

export class NotWritableError extends Error {}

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
			new NotWritableError(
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

	return {
		catalog: async () => ({
			components: catalogFromDocgen(
				await options.loadDocgen(),
				options.projectRoot,
				options.isComponentModule,
			),
			writableDirectories: options.writableDirectories,
		}),

		readMock: async ({ path }) =>
			readMock(await readFile(await locate(path), "utf8"), path, csfOptions),

		writeMock: async ({ file }) => {
			const location = await locate(file.path);
			const current = await readFile(location, "utf8");
			const written = writeMock(current, file, csfOptions);
			if (written.kind === "conflict") return { kind: "conflict" };
			if (written.source === current)
				return {
					kind: "saved",
					file: readMock(current, file.path, csfOptions).file,
				};
			assertWritten(file, readMock(written.source, file.path, csfOptions).file);
			const formatted = await options.format(written.source, file.path);
			if ((await readFile(location, "utf8")) !== current)
				return { kind: "conflict" };
			await writeFile(location, formatted);
			return {
				kind: "saved",
				file: readMock(formatted, file.path, csfOptions).file,
			};
		},
	};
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
	}
}
