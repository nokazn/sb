import {
	type ElementNode,
	type Literal,
	type MockFile,
	type MockStory,
	type Node,
	type NodeId,
	temporaryNodeId,
} from "./model.ts";
import type { ReadMockResult } from "./protocol.ts";
import {
	findNode,
	findParent,
	insertNode,
	matchNodeIds,
	moveNode,
	removeNode,
	updateNode,
} from "./tree.ts";

export type SaveStatus =
	| { readonly kind: "idle" }
	| { readonly kind: "saving" }
	| { readonly kind: "conflict" }
	| { readonly kind: "failed"; readonly message: string };

/** The text field whose keystrokes go into the latest undo step instead of new ones. */
export type TypingField = { readonly id: NodeId; readonly field: string };

export type Session = {
	readonly storyId: string;
	readonly exportName: string;
	/** The file as last read or saved. */
	readonly file: MockFile;
	readonly root: ElementNode;
	/** Earlier roots, the most recent last. */
	readonly undo: readonly ElementNode[];
	readonly redo: readonly ElementNode[];
	readonly selection: NodeId | null;
	readonly typing: TypingField | null;
	readonly status: SaveStatus;
};

export type EditorState =
	| { readonly phase: "closed" }
	| { readonly phase: "opening"; readonly storyId: string }
	| {
			readonly phase: "unavailable";
			readonly storyId: string;
			readonly reason: string;
	  }
	| { readonly phase: "editing"; readonly session: Session };

export type EditorAction =
	| { readonly type: "open"; readonly storyId: string }
	| {
			readonly type: "opened";
			readonly storyId: string;
			readonly exportName: string;
			readonly result: ReadMockResult;
	  }
	| {
			readonly type: "openFailed";
			readonly storyId: string;
			readonly reason: string;
	  }
	| { readonly type: "close" }
	/** Drop the edits and the history, back to the story as the file has it. */
	| { readonly type: "discard" }
	| { readonly type: "select"; readonly id: NodeId | null }
	| {
			readonly type: "insert";
			readonly node: Node;
			readonly parentId: NodeId;
			readonly index: number;
	  }
	| {
			readonly type: "move";
			readonly id: NodeId;
			readonly parentId: NodeId;
			readonly index: number;
	  }
	| { readonly type: "remove"; readonly id: NodeId }
	| {
			readonly type: "setProp";
			readonly id: NodeId;
			readonly name: string;
			readonly value: Literal | undefined;
			readonly typing: boolean;
	  }
	| {
			/** Replace the children of an element with one text, or none when `value` is empty. */
			readonly type: "setText";
			readonly id: NodeId;
			readonly value: string;
			readonly typing: boolean;
	  }
	| { readonly type: "endTyping" }
	| { readonly type: "undo" }
	| { readonly type: "redo" }
	| { readonly type: "saveStarted"; readonly storyId: string }
	| {
			readonly type: "saved";
			readonly storyId: string;
			readonly file: MockFile;
	  }
	| {
			/** The file as it is on disk after a save conflicted. */
			readonly type: "rebase";
			readonly storyId: string;
			readonly file: MockFile;
	  }
	| { readonly type: "saveConflicted"; readonly storyId: string }
	| {
			readonly type: "saveFailed";
			readonly storyId: string;
			readonly message: string;
	  };

export const closedEditor: EditorState = { phase: "closed" };

export function editorReducer(
	state: EditorState,
	action: EditorAction,
): EditorState {
	switch (action.type) {
		case "open":
			return { phase: "opening", storyId: action.storyId };
		case "opened":
			return state.phase === "opening" && state.storyId === action.storyId
				? opened(action)
				: state;
		case "openFailed":
			return state.phase === "opening" && state.storyId === action.storyId
				? {
						phase: "unavailable",
						storyId: action.storyId,
						reason: action.reason,
					}
				: state;
		case "close":
			return closedEditor;
		default: {
			if (state.phase !== "editing") return state;
			const session = sessionReducer(state.session, action);
			return session === state.session ? state : { phase: "editing", session };
		}
	}
}

function opened(
	action: Extract<EditorAction, { type: "opened" }>,
): EditorState {
	const { file, unsupported } = action.result;
	const story = storyOf(file, action.exportName);
	if (!story)
		return {
			phase: "unavailable",
			storyId: action.storyId,
			reason:
				unsupported.find(({ exportName }) => exportName === action.exportName)
					?.reason ?? `${action.exportName} is not in ${file.path}`,
		};
	return {
		phase: "editing",
		session: {
			storyId: action.storyId,
			exportName: action.exportName,
			file,
			root: story.root,
			undo: [],
			redo: [],
			selection: null,
			typing: null,
			status: { kind: "idle" },
		},
	};
}

const storyOf = (file: MockFile, exportName: string): MockStory | undefined =>
	file.stories.find((story) => story.exportName === exportName);

function sessionReducer(session: Session, action: EditorAction): Session {
	if ("storyId" in action && action.storyId !== session.storyId) return session;
	const saving = session.status.kind === "saving";
	switch (action.type) {
		case "select":
			return { ...session, selection: action.id, typing: null };
		case "endTyping":
			return session.typing ? { ...session, typing: null } : session;
		case "discard": {
			const story = storyOf(session.file, session.exportName);
			return story
				? {
						...session,
						root: story.root,
						undo: [],
						redo: [],
						selection: null,
						typing: null,
					}
				: session;
		}
		case "saveStarted":
			return saving ? session : { ...session, status: { kind: "saving" } };
		case "saved":
			return saved(session, action.file);
		case "rebase":
			return rebased(session, action.file);
		case "saveConflicted":
			return { ...session, status: { kind: "conflict" } };
		case "saveFailed":
			return {
				...session,
				status: { kind: "failed", message: action.message },
			};
	}
	if (saving) return session;
	switch (action.type) {
		case "insert":
			return edit(
				session,
				insertNode(session.root, action.parentId, action.index, action.node),
				{ selection: action.node.id },
			);
		case "move":
			return edit(
				session,
				moveNode(session.root, action.id, action.parentId, action.index),
				{ selection: action.id },
			);
		case "remove":
			return action.id === session.root.id
				? session
				: edit(session, removeNode(session.root, action.id), {
						selection: null,
					});
		case "setProp":
			return edit(
				session,
				updateNode(session.root, action.id, (node) =>
					node.kind === "element"
						? {
								...node,
								props: withProp(node.props, action.name, action.value),
							}
						: node,
				),
				{
					typing: action.typing ? { id: action.id, field: action.name } : null,
				},
			);
		case "setText":
			return edit(
				session,
				updateNode(session.root, action.id, (node) =>
					node.kind === "element" ? withText(node, action.value) : node,
				),
				{ typing: action.typing ? { id: action.id, field: "children" } : null },
			);
		case "undo":
			return travel(session, "undo", "redo");
		case "redo":
			return travel(session, "redo", "undo");
		default:
			return session;
	}
}

/**
 * Apply a new root as one undo step. Keystrokes in the field that is still being typed in replace
 * the latest step instead of adding one.
 */
function edit(
	session: Session,
	root: ElementNode,
	options: { selection?: NodeId | null; typing?: TypingField | null },
): Session {
	if (root === session.root) return session;
	const typing = options.typing ?? null;
	const continuesTyping =
		typing !== null &&
		session.typing?.id === typing.id &&
		session.typing.field === typing.field;
	return {
		...session,
		root,
		undo: continuesTyping ? session.undo : [...session.undo, session.root],
		redo: [],
		selection:
			options.selection === undefined ? session.selection : options.selection,
		typing,
	};
}

function travel(
	session: Session,
	from: "undo" | "redo",
	to: "undo" | "redo",
): Session {
	const root = session[from].at(-1);
	if (!root) return session;
	return {
		...session,
		root,
		[from]: session[from].slice(0, -1),
		[to]: [...session[to], session.root],
		selection:
			session.selection && findNode(root, session.selection)
				? session.selection
				: null,
		typing: null,
	};
}

const withProp = (
	props: ElementNode["props"],
	name: string,
	value: Literal | undefined,
): ElementNode["props"] => {
	if (value !== undefined)
		return { ...props, [name]: { kind: "literal", value } };
	const { [name]: _removed, ...rest } = props;
	return rest;
};

function withText(element: ElementNode, value: string): ElementNode {
	const [current] = element.children;
	const id =
		current?.kind === "text"
			? current.id
			: temporaryNodeId(`${element.id}:text`);
	return {
		...element,
		props: withProp(element.props, "children", undefined),
		children: value === "" ? [] : [{ kind: "text", id, value }],
	};
}

/**
 * Take the saved file as the new base. Its ids are offsets into the saved code, so the selection and
 * both histories move to them; a node of an older tree that is not in the saved one gets an id that
 * no offset can take.
 */
function saved(session: Session, file: MockFile): Session {
	const story = storyOf(file, session.exportName);
	if (!story)
		return {
			...session,
			status: {
				kind: "failed",
				message: `${session.exportName} is no longer in ${file.path}`,
			},
		};
	const base = {
		...session,
		file,
		root: story.root,
		typing: null,
		status: { kind: "idle" },
	} as const;
	const ids = matchNodeIds(session.root, story.root);
	if (!ids) return { ...base, undo: [], redo: [], selection: null };
	const rebase = (root: ElementNode) =>
		remap(
			root,
			(id) => ids.get(id) ?? temporaryNodeId(`${session.file.hash}:${id}`),
		);
	return {
		...base,
		undo: session.undo.map(rebase),
		redo: session.redo.map(rebase),
		selection: session.selection ? (ids.get(session.selection) ?? null) : null,
	};
}

/**
 * Take a file that changed on disk as the new base when the edited story is as it was in the loaded
 * file, so that a board move or an edit of another story does not block the save. The ids move to
 * the new file's offsets, and the edits, the selection and both histories follow them. When the
 * edited story itself changed, the save is a conflict.
 */
function rebased(session: Session, file: MockFile): Session {
	const before = storyOf(session.file, session.exportName);
	const after = storyOf(file, session.exportName);
	const ids =
		before && after && contentOf(before) === contentOf(after)
			? matchNodeIds(before.root, after.root)
			: undefined;
	if (!ids) return { ...session, status: { kind: "conflict" } };
	const rebase = (root: ElementNode) => remap(root, (id) => ids.get(id) ?? id);
	return {
		...session,
		file,
		root: rebase(session.root),
		undo: session.undo.map(rebase),
		redo: session.redo.map(rebase),
		selection: session.selection
			? (ids.get(session.selection) ?? session.selection)
			: null,
		typing: null,
	};
}

/** The story as code without its ids, which index into one version of the file, or its board position. */
const contentOf = (story: MockStory) =>
	JSON.stringify([story.readonlyStatements, shapeOf(story.root)]);

const shapeOf = (node: Node): unknown => {
	switch (node.kind) {
		case "element":
			return [
				node.component,
				node.importPath,
				node.props,
				node.children.map(shapeOf),
			];
		case "text":
			return ["text", node.value];
		case "opaque":
			return ["opaque", node.source];
	}
};

function remap<T extends Node>(node: T, idOf: (id: NodeId) => NodeId): T {
	const id = idOf(node.id);
	if (node.kind !== "element") return { ...node, id };
	return {
		...node,
		id,
		children: node.children.map((child) => remap(child, idOf)),
	};
}

export const isDirty = (session: Session) => {
	const story = storyOf(session.file, session.exportName);
	return !story || matchNodeIds(story.root, session.root) === undefined;
};

/** The file a save sends: the loaded file with the edited story's tree. */
export const fileToSave = (session: Session): MockFile => ({
	...session.file,
	stories: session.file.stories.map((story) =>
		story.exportName === session.exportName
			? { ...story, root: session.root }
			: story,
	),
});

/** Where an insertion without a drop target goes: into the selected container, after the selected node, or at the end of the root. */
export function insertionPoint(
	session: Session,
	isContainer: (node: ElementNode) => boolean,
): { parentId: NodeId; index: number } {
	const selected = session.selection
		? findNode(session.root, session.selection)
		: undefined;
	if (selected?.kind === "element" && isContainer(selected))
		return { parentId: selected.id, index: selected.children.length };
	const parent = selected && findParent(session.root, selected.id);
	if (parent) return { parentId: parent.parent.id, index: parent.index + 1 };
	return { parentId: session.root.id, index: session.root.children.length };
}
