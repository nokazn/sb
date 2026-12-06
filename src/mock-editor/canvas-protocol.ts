/**
 * Messages between the Manager, which owns the editing session, and the canvas in the Preview,
 * which renders it and reports gestures. Payloads are JSON strings, like the server's.
 */
import type { ElementNode, NodeId, ProjectPath } from "./model.ts";

/** The global the toolbar button sets while a story is open in the editor. */
export const editGlobal = "mockEdit";

/** The story parameter that configures the editor for a story. */
export const editorParameter = "mockEditor";

export type EditorParameter = {
	/** Hide the toolbar button, as on the board. */
	readonly disable?: boolean;
};

/** The Preview asks the Manager to show a story, once Storybook's index has it. */
export const openStoryEvent = "mock-editor/open-story";

export type OpenStoryRequest = {
	readonly importPath: ProjectPath;
	readonly exportName: string;
	/** Open the story in the editor too. */
	readonly edit: boolean;
};

export const canvasStateEvent = "mock-editor/canvas-state";
export const canvasReadyEvent = "mock-editor/canvas-ready";
export const canvasCommandEvent = "mock-editor/canvas-command";

/** The drag data type of a palette entry; the data is the component name. */
export const paletteDragType = "application/x-mock-editor-component";

/** Prefix of the React key that carries a node's id, so the canvas can find the node's DOM. */
export const nodeKeyPrefix = "mock-node:";

export type CanvasState = {
	readonly storyId: string;
	readonly root: ElementNode;
	readonly selection: NodeId | null;
	/** Components whose `children` is a ReactNode slot. */
	readonly containers: readonly string[];
	/** Whether the server compiles classes with the project's Tailwind, for classes not saved yet. */
	readonly tailwind: boolean;
};

export type CanvasCommand =
	| { readonly type: "select"; readonly id: NodeId | null }
	| {
			readonly type: "move";
			readonly id: NodeId;
			readonly parentId: NodeId;
			readonly index: number;
	  }
	| {
			readonly type: "insertComponent";
			readonly component: string;
			readonly parentId: NodeId;
			readonly index: number;
	  }
	| { readonly type: "remove"; readonly id: NodeId }
	| { readonly type: "undo" }
	| { readonly type: "redo" };
