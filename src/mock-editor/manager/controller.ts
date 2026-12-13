import {
	type CanvasCommand,
	type CanvasState,
	canvasCommandEvent,
	canvasReadyEvent,
	canvasStateEvent,
	type OpenStoryRequest,
	openStoryEvent,
} from "../canvas-protocol.ts";
import type { NodeId, ProjectPath } from "../model.ts";
import {
	type Catalog,
	type Channel,
	call,
	type MockSourceCheck,
	type WriteMockResult,
} from "../protocol.ts";
import {
	closedEditor,
	type EditorAction,
	type EditorState,
	editorReducer,
	fileToSave,
	insertionPoint,
	type Session,
} from "../session.ts";
import { elementFromCatalog, isContainer } from "../tree.ts";

export type CatalogState =
	| { readonly kind: "loading" }
	| { readonly kind: "loaded"; readonly catalog: Catalog }
	| { readonly kind: "failed"; readonly message: string };

export type ManagerState = {
	readonly catalog: CatalogState;
	readonly editor: EditorState;
	/** A story to show once Storybook's index has it, such as a mock just created. */
	readonly pendingOpen: OpenStoryRequest | null;
	/** Whether a story outside the writable directories can be copied into a mock; null while asking. */
	readonly sourceCheck: {
		readonly storyId: string;
		readonly check: MockSourceCheck | null;
	} | null;
};

type ManagerAction =
	| EditorAction
	| { readonly type: "catalogLoaded"; readonly catalog: Catalog }
	| { readonly type: "catalogFailed"; readonly message: string }
	| { readonly type: "requestOpen"; readonly request: OpenStoryRequest }
	| { readonly type: "openHandled" }
	| {
			readonly type: "sourceChecked";
			readonly storyId: string;
			readonly check: MockSourceCheck | null;
	  };

function managerReducer(
	state: ManagerState,
	action: ManagerAction,
): ManagerState {
	switch (action.type) {
		case "catalogLoaded":
			return { ...state, catalog: { kind: "loaded", catalog: action.catalog } };
		case "catalogFailed":
			return state.catalog.kind === "loaded"
				? state
				: { ...state, catalog: { kind: "failed", message: action.message } };
		case "requestOpen":
			return { ...state, pendingOpen: action.request };
		case "openHandled":
			return state.pendingOpen ? { ...state, pendingOpen: null } : state;
		case "sourceChecked":
			return action.check !== null &&
				state.sourceCheck?.storyId !== action.storyId
				? state
				: {
						...state,
						sourceCheck: { storyId: action.storyId, check: action.check },
					};
		default: {
			const editor = editorReducer(state.editor, action);
			return editor === state.editor ? state : { ...state, editor };
		}
	}
}

export type StoryEntry = {
	readonly storyId: string;
	readonly importPath: string;
	readonly exportName: string;
};

export type Controller = ReturnType<typeof createController>;

const messageOf = (error: unknown) =>
	error instanceof Error ? error.message : String(error);

const componentsOf = (catalog: CatalogState) =>
	catalog.kind === "loaded" ? catalog.catalog.components : [];

/** The Manager's side of the editor: the session store, the server calls and the canvas sync. */
export function createController(channel: Channel) {
	let state: ManagerState = {
		catalog: { kind: "loading" },
		editor: closedEditor,
		pendingOpen: null,
		sourceCheck: null,
	};
	const listeners = new Set<() => void>();

	const publish = () => {
		if (state.editor.phase !== "editing") return;
		const { session } = state.editor;
		const canvasState: CanvasState = {
			storyId: session.storyId,
			root: session.root,
			selection: session.selection,
			containers: componentsOf(state.catalog)
				.filter(isContainer)
				.map((component) => component.name),
			tailwind:
				state.catalog.kind === "loaded" &&
				state.catalog.catalog.theme.kind === "loaded",
		};
		channel.emit(canvasStateEvent, JSON.stringify(canvasState));
	};

	const dispatch = (action: ManagerAction) => {
		const next = managerReducer(state, action);
		if (next === state) return;
		state = next;
		publish();
		for (const listener of listeners) listener();
	};

	let latestCatalogRequest = 0;
	const loadCatalog = async () => {
		const request = ++latestCatalogRequest;
		try {
			const catalog = await call(channel, "catalog", {});
			if (request === latestCatalogRequest)
				dispatch({ type: "catalogLoaded", catalog });
		} catch (error) {
			if (request === latestCatalogRequest)
				dispatch({ type: "catalogFailed", message: messageOf(error) });
		}
	};

	const open = async ({ storyId, importPath, exportName }: StoryEntry) => {
		dispatch({ type: "open", storyId });
		void loadCatalog();
		try {
			const result = await call(channel, "readMock", { path: importPath });
			dispatch({ type: "opened", storyId, exportName, result });
		} catch (error) {
			dispatch({ type: "openFailed", storyId, reason: messageOf(error) });
		}
	};

	const write = (session: Session) =>
		call(channel, "writeMock", { file: fileToSave(session) });

	/** After a conflict: take the file on disk as the base when the reducer can, and write once more. */
	const rebaseAndWrite = async (
		storyId: string,
		path: ProjectPath,
	): Promise<WriteMockResult> => {
		const { file } = await call(channel, "readMock", { path });
		dispatch({ type: "rebase", storyId, file });
		const { editor } = state;
		return editor.phase === "editing" &&
			editor.session.storyId === storyId &&
			editor.session.status.kind === "saving"
			? write(editor.session)
			: { kind: "conflict" };
	};

	const save = async () => {
		if (state.editor.phase !== "editing") return;
		const { session } = state.editor;
		const { storyId } = session;
		dispatch({ type: "saveStarted", storyId });
		try {
			const first = await write(session);
			const result =
				first.kind === "saved"
					? first
					: await rebaseAndWrite(storyId, session.file.path);
			dispatch(
				result.kind === "saved"
					? { type: "saved", storyId, file: result.file }
					: { type: "saveConflicted", storyId },
			);
		} catch (error) {
			dispatch({ type: "saveFailed", storyId, message: messageOf(error) });
		}
	};

	const checkSource = async ({
		storyId,
		importPath,
		exportName,
	}: StoryEntry) => {
		dispatch({ type: "sourceChecked", storyId, check: null });
		const check = await call(channel, "checkMockSource", {
			source: { kind: "story", path: importPath, exportName },
		}).catch(
			(error: unknown): MockSourceCheck => ({
				kind: "unsupported",
				reason: messageOf(error),
			}),
		);
		dispatch({ type: "sourceChecked", storyId, check });
	};

	/**
	 * Copy a story into a new mock, inside `container` when one is given, and open the mock in the
	 * editor. Answers why it failed, if it did.
	 */
	const duplicate = async (
		name: string,
		{ importPath, exportName }: StoryEntry,
		container: string | undefined,
	): Promise<string | undefined> => {
		try {
			const created = await call(channel, "createMock", {
				name,
				source: {
					kind: "story",
					path: importPath,
					exportName,
					...(container === undefined ? {} : { container }),
				},
			});
			dispatch({
				type: "requestOpen",
				request: {
					importPath: created.path,
					exportName: created.exportName,
					edit: true,
				},
			});
			return undefined;
		} catch (error) {
			return messageOf(error);
		}
	};

	const insertComponent = (
		name: string,
		target?: { readonly parentId: NodeId; readonly index: number },
	) => {
		const component = componentsOf(state.catalog).find(
			(candidate) => candidate.name === name,
		);
		if (!component || state.editor.phase !== "editing") return;
		const point =
			target ??
			insertionPoint(state.editor.session, (node) =>
				isContainer(
					componentsOf(state.catalog).find(
						(candidate) => candidate.name === node.component,
					),
				),
			);
		dispatch({
			type: "insert",
			node: elementFromCatalog(component, crypto.randomUUID()),
			parentId: point.parentId,
			index: point.index,
		});
	};

	const runCommand = (command: CanvasCommand) => {
		switch (command.type) {
			case "insertComponent":
				return insertComponent(command.component, {
					parentId: command.parentId,
					index: command.index,
				});
			case "select":
			case "move":
			case "remove":
			case "undo":
			case "redo":
				return dispatch(command);
		}
	};

	channel.on(canvasReadyEvent, publish);
	channel.on(canvasCommandEvent, (json: string) =>
		runCommand(JSON.parse(json) as CanvasCommand),
	);
	channel.on(openStoryEvent, (json: string) =>
		dispatch({
			type: "requestOpen",
			request: JSON.parse(json) as OpenStoryRequest,
		}),
	);
	void loadCatalog();

	return {
		getState: () => state,
		subscribe: (listener: () => void) => {
			listeners.add(listener);
			return () => listeners.delete(listener);
		},
		dispatch: (action: EditorAction) => dispatch(action),
		requestOpen: (request: OpenStoryRequest) =>
			dispatch({ type: "requestOpen", request }),
		openHandled: () => dispatch({ type: "openHandled" }),
		checkSource,
		duplicate,
		open,
		close: () => dispatch({ type: "close" }),
		save,
		insertComponent,
	};
}
