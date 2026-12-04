/**
 * The editing tree shared by the server and the editor. The CSF file is the source of truth: the
 * server derives this tree from it on every read, and writes edits back into it.
 */

/**
 * Identifies a node within one MockFile. A node read from the file is identified by its start
 * offset in that file, so ids change when the file is saved. A node added in the editor has a
 * temporary id until the next save.
 */
export type NodeId = string & { readonly __brand: "NodeId" };

export const offsetNodeId = (offset: number) => String(offset) as NodeId;

export const temporaryNodeId = (unique: string) => `new:${unique}` as NodeId;

export type Literal = string | number | boolean;

export type PropValue =
	| { readonly kind: "literal"; readonly value: Literal }
	| { readonly kind: "opaque"; readonly source: string };

export type ElementNode = {
	readonly kind: "element";
	readonly id: NodeId;
	/** The JSX tag: a name the file imports under the same name it exports. */
	readonly component: string;
	/** See {@link ProjectPath} for the format. */
	readonly importPath: string;
	readonly props: Readonly<Record<string, PropValue>>;
	readonly children: readonly Node[];
};

export type TextNode = {
	readonly kind: "text";
	readonly id: NodeId;
	readonly value: string;
};

/** Code outside the editable subset. It can be moved, and is written back as it was. */
export type OpaqueNode = {
	readonly kind: "opaque";
	readonly id: NodeId;
	readonly source: string;
};

export type Node = ElementNode | TextNode | OpaqueNode;

/** The parts of an element that a palette entry or an args-only story supplies. */
export type ElementTemplate = Pick<
	ElementNode,
	"component" | "importPath" | "props"
>;

export type Position = { readonly x: number; readonly y: number };

export type MockStory = {
	readonly exportName: string;
	/** `parameters.board.position`, or the origin when the story has none. */
	readonly board: { readonly position: Position };
	readonly root: ElementNode;
	/** Statements in `render` before the returned JSX, such as hook calls. */
	readonly readonlyStatements: readonly string[];
};

/**
 * A path relative to the project root, in the `./mocks/Login.stories.tsx` form Storybook's index
 * uses. An import path in this form points into the project; any other is a package specifier.
 */
export type ProjectPath = string;

export type MockFile = {
	readonly path: ProjectPath;
	/** Hash of the file content the ids index into. A save against another hash is a conflict. */
	readonly hash: string;
	readonly stories: readonly MockStory[];
};

/** A story of a mock file that the editor cannot open, and why. */
export type UnsupportedStory = {
	readonly exportName: string;
	readonly reason: string;
};
