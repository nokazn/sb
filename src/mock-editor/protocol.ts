/**
 * Messages between the editor (Manager and Preview) and the server preset. Payloads travel as JSON
 * strings: the websocket channel cuts objects nested deeper than 15 levels, and a tree is deeper.
 */
import type {
	MockFile,
	Position,
	ProjectPath,
	UnsupportedStory,
} from "./model.ts";
import type { Tokens } from "./style.ts";

export type PropType =
	| { readonly kind: "string" }
	| { readonly kind: "number" }
	| { readonly kind: "boolean" }
	| { readonly kind: "enum"; readonly values: readonly string[] }
	/** A `ReactNode` slot: placed elements become children. */
	| { readonly kind: "node" }
	| { readonly kind: "unsupported"; readonly summary: string };

export type PropSpec = {
	readonly name: string;
	readonly required: boolean;
	readonly type: PropType;
};

export type CatalogComponent = {
	readonly name: string;
	readonly importPath: ProjectPath;
	readonly props: readonly PropSpec[];
};

export type Catalog = {
	readonly components: readonly CatalogComponent[];
	/** Directories, relative to the project root, whose stories the editor may write. */
	readonly writableDirectories: readonly string[];
	readonly theme: ThemeTokens;
};

/**
 * The tokens of the project's Tailwind theme. Without a theme, or when the theme fails to load, a
 * `className` is edited as a plain string; a failure keeps the reason to show beside it.
 */
export type ThemeTokens =
	| { readonly kind: "none" }
	| { readonly kind: "loaded"; readonly tokens: Tokens }
	| { readonly kind: "failed"; readonly message: string };

export type ReadMockResult = {
	readonly file: MockFile;
	readonly unsupported: readonly UnsupportedStory[];
};

/** The file as written, or a conflict when it changed on disk since it was read. */
export type WriteMockResult =
	| ({ readonly kind: "saved" } & ReadMockResult)
	| { readonly kind: "conflict" };

export type MoveStoryParams = {
	readonly path: ProjectPath;
	readonly exportName: string;
	readonly position: Position;
	/** Hash of the file the position was read from. */
	readonly hash: string;
};

/** What a new mock starts from. */
export type MockSource =
	/** One container component of the catalog, empty. */
	| { readonly kind: "blank"; readonly component: string }
	/** A copy of a story anywhere in the project. The story's file is only read. */
	| {
			readonly kind: "story";
			readonly path: ProjectPath;
			readonly exportName: string;
			/**
			 * The catalog container that becomes the root, with the copy as its only child. Required
			 * when the copy's root is not a container, and refused when it is one.
			 */
			readonly container?: string;
	  };

export type MockSourceCheck =
	| {
			readonly kind: "supported";
			/** Whether creating the mock needs a container to wrap the copy in. */
			readonly containerRequired: boolean;
	  }
	| { readonly kind: "unsupported"; readonly reason: string };

export type CreateMockParams = {
	/** Matches {@link mockNamePattern}. */
	readonly name: string;
	readonly source: MockSource;
};

export type CreateMockResult = {
	readonly path: ProjectPath;
	readonly exportName: string;
};

export type Methods = {
	catalog: { params: Record<string, never>; result: Catalog };
	readMock: { params: { path: ProjectPath }; result: ReadMockResult };
	writeMock: { params: { file: MockFile }; result: WriteMockResult };
	moveStory: { params: MoveStoryParams; result: WriteMockResult };
	checkMockSource: {
		params: { source: MockSource };
		result: MockSourceCheck;
	};
	createMock: { params: CreateMockParams; result: CreateMockResult };
	/** The CSS the project's Tailwind generates for classes, each without whitespace. */
	classCss: {
		params: { classes: readonly string[] };
		result: { css: string };
	};
};

/** A mock's name: a PascalCase identifier, used for its file name and its title. */
export const mockNamePattern = /^[A-Z][A-Za-z0-9]*$/;

export type Method = keyof Methods;

export const requestEvent = "mock-editor/request";
export const responseEvent = "mock-editor/response";

export type RequestMessage = {
	readonly id: string;
	readonly method: Method;
	readonly params: string;
};

export type ResponseMessage =
	| { readonly id: string; readonly ok: true; readonly result: string }
	| { readonly id: string; readonly ok: false; readonly error: string };

export type Channel = {
	on<Payload>(event: string, listener: (payload: Payload) => void): void;
	off<Payload>(event: string, listener: (payload: Payload) => void): void;
	emit(event: string, payload: unknown): void;
};

const responseTimeoutMilliseconds = 30_000;

export function call<M extends Method>(
	channel: Channel,
	method: M,
	params: Methods[M]["params"],
): Promise<Methods[M]["result"]> {
	const id = crypto.randomUUID();
	return new Promise((resolve, reject) => {
		const settle = () => {
			clearTimeout(timer);
			channel.off(responseEvent, onResponse);
		};
		const onResponse = (message: ResponseMessage) => {
			if (message.id !== id) return;
			settle();
			if (message.ok) resolve(JSON.parse(message.result));
			else reject(new Error(message.error));
		};
		const timer = setTimeout(() => {
			settle();
			reject(new Error(`${method} got no answer from the mock editor preset`));
		}, responseTimeoutMilliseconds);
		channel.on(responseEvent, onResponse);
		const request: RequestMessage = {
			id,
			method,
			params: JSON.stringify(params),
		};
		channel.emit(requestEvent, request);
	});
}

/** The path without its `./`, or undefined when it does not stay inside the project root. */
function projectRelative(path: ProjectPath): string | undefined {
	if (!path.startsWith("./")) return undefined;
	const relative = path.slice(2);
	return relative
		.split("/")
		.some((segment) => ["", ".", ".."].includes(segment))
		? undefined
		: relative;
}

/**
 * Whether `path` names a story file inside the project, which the editor may read to copy a story.
 * The server checks the real path on disk as well.
 */
export const isStoryPath = (path: ProjectPath): boolean =>
	/\.stories\.[jt]sx?$/.test(path) && projectRelative(path) !== undefined;

/**
 * Whether the story file at `path` lies in one of the writable directories and can hold JSX. The
 * server checks the real path on disk as well.
 */
export function isWritablePath(
	path: ProjectPath,
	writableDirectories: readonly string[],
): boolean {
	const relative = projectRelative(path);
	return (
		relative !== undefined &&
		/\.stories\.[jt]sx$/.test(relative) &&
		writableDirectories.some((directory) =>
			relative.startsWith(`${directory}/`),
		)
	);
}
