/**
 * Messages between the editor (Manager and Preview) and the server preset. Payloads travel as JSON
 * strings: the websocket channel cuts objects nested deeper than 15 levels, and a tree is deeper.
 */
import type { MockFile, ProjectPath, UnsupportedStory } from "./model.ts";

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
};

export type ReadMockResult = {
	readonly file: MockFile;
	readonly unsupported: readonly UnsupportedStory[];
};

export type WriteMockResult =
	| { readonly kind: "saved"; readonly file: MockFile }
	| { readonly kind: "conflict" };

export type Methods = {
	catalog: { params: Record<string, never>; result: Catalog };
	readMock: { params: { path: ProjectPath }; result: ReadMockResult };
	writeMock: { params: { file: MockFile }; result: WriteMockResult };
};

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

/**
 * Whether the story file at `path` lies in one of the writable directories. The server checks the
 * real path on disk as well.
 */
export function isWritablePath(
	path: ProjectPath,
	writableDirectories: readonly string[],
): boolean {
	if (!path.startsWith("./") || !/\.stories\.[jt]sx$/.test(path)) return false;
	const segments = path.slice(2).split("/");
	if (segments.some((segment) => ["", ".", ".."].includes(segment)))
		return false;
	const relative = segments.join("/");
	return writableDirectories.some((directory) =>
		relative.startsWith(`${directory}/`),
	);
}
