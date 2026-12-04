import {
	type CanvasCommand,
	type CanvasState,
	canvasCommandEvent,
	canvasReadyEvent,
	canvasStateEvent,
} from "../canvas-protocol.ts";
import {
	type ElementNode,
	type Literal,
	type NodeId,
	temporaryNodeId,
} from "../model.ts";
import {
	type Catalog,
	type CatalogComponent,
	type Channel,
	call,
	type PropType,
} from "../protocol.ts";
import {
	closedEditor,
	type EditorAction,
	type EditorState,
	editorReducer,
	fileToSave,
	insertionPoint,
} from "../session.ts";

export type CatalogState =
	| { readonly kind: "loading" }
	| { readonly kind: "loaded"; readonly catalog: Catalog }
	| { readonly kind: "failed"; readonly message: string };

export type ManagerState = {
	readonly catalog: CatalogState;
	readonly editor: EditorState;
};

type ManagerAction =
	| EditorAction
	| { readonly type: "catalogLoaded"; readonly catalog: Catalog }
	| { readonly type: "catalogFailed"; readonly message: string };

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

const isContainer = (component: CatalogComponent | undefined) =>
	component?.props.some(
		(prop) => prop.name === "children" && prop.type.kind === "node",
	) ?? false;

/** The Manager's side of the editor: the session store, the server calls and the canvas sync. */
export function createController(channel: Channel) {
	let state: ManagerState = {
		catalog: { kind: "loading" },
		editor: closedEditor,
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

	const loadCatalog = async () => {
		try {
			dispatch({
				type: "catalogLoaded",
				catalog: await call(channel, "catalog", {}),
			});
		} catch (error) {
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

	const save = async () => {
		if (state.editor.phase !== "editing") return;
		const { session } = state.editor;
		const { storyId } = session;
		dispatch({ type: "saveStarted", storyId });
		try {
			const result = await call(channel, "writeMock", {
				file: fileToSave(session),
			});
			dispatch(
				result.kind === "saved"
					? { type: "saved", storyId, file: result.file }
					: { type: "saveConflicted", storyId },
			);
		} catch (error) {
			dispatch({ type: "saveFailed", storyId, message: messageOf(error) });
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
	void loadCatalog();

	return {
		getState: () => state,
		subscribe: (listener: () => void) => {
			listeners.add(listener);
			return () => listeners.delete(listener);
		},
		dispatch: (action: EditorAction) => dispatch(action),
		open,
		close: () => dispatch({ type: "close" }),
		save,
		insertComponent,
	};
}

function initialValue(type: PropType, name: string): Literal | undefined {
	switch (type.kind) {
		case "string":
			return name;
		case "number":
			return 0;
		case "boolean":
			return false;
		case "enum":
			return type.values[0];
		default:
			return undefined;
	}
}

/** A new element with the props its component requires, filled with placeholder values. */
function elementFromCatalog(
	component: CatalogComponent,
	unique: string,
): ElementNode {
	const id = temporaryNodeId(unique);
	const required = component.props.filter((prop) => prop.required);
	const textChild = required.some(
		(prop) => prop.name === "children" && prop.type.kind === "string",
	);
	return {
		kind: "element",
		id,
		component: component.name,
		importPath: component.importPath,
		props: Object.fromEntries(
			required.flatMap((prop) => {
				const value =
					prop.name === "children"
						? undefined
						: initialValue(prop.type, component.name);
				return value === undefined
					? []
					: [[prop.name, { kind: "literal", value } as const]];
			}),
		),
		children: textChild
			? [
					{
						kind: "text",
						id: temporaryNodeId(`${unique}:text`),
						value: component.name,
					},
				]
			: [],
	};
}
