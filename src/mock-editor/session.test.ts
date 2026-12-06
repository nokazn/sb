import { describe, expect, it } from "vitest";
import {
	type ElementNode,
	type MockFile,
	type Node,
	offsetNodeId,
	temporaryNodeId,
} from "./model.ts";
import {
	closedEditor,
	type EditorAction,
	type EditorState,
	editorReducer,
	fileToSave,
	isDirty,
	type Session,
} from "./session.ts";
import { componentsOf, findNode } from "./tree.ts";

const storyId = "mocks-login--default";

const button = (offset: number, label: string): ElementNode => ({
	kind: "element",
	id: offsetNodeId(offset),
	component: "Button",
	importPath: "./src/components/Button.tsx",
	props: { label: { kind: "literal", value: label } },
	children: [],
});

const stack = (offset: number, children: readonly Node[]): ElementNode => ({
	kind: "element",
	id: offsetNodeId(offset),
	component: "Stack",
	importPath: "./src/components/Stack.tsx",
	props: {},
	children,
});

const fileOf = (
	hash: string,
	root: ElementNode,
	position = { x: 0, y: 0 },
): MockFile => ({
	path: "./mocks/Login.stories.tsx",
	hash,
	stories: [
		{
			exportName: "Default",
			board: { position },
			root,
			readonlyStatements: [],
		},
	],
});

const loaded = fileOf(
	"before",
	stack(100, [button(200, "Continue"), button(300, "Forgot password")]),
);

function run(...actions: EditorAction[]): Session {
	const state = [
		{ type: "open", storyId } as const,
		{
			type: "opened",
			storyId,
			exportName: "Default",
			result: { file: loaded, unsupported: [] },
		} as const,
		...actions,
	].reduce<EditorState>(editorReducer, closedEditor);
	if (state.phase !== "editing") throw new Error(`editor is ${state.phase}`);
	return state.session;
}

const labels = (root: Node) =>
	[...componentsOf(root)].flatMap((node) =>
		node.props.label?.kind === "literal" ? [node.props.label.value] : [],
	);

const setLabel = (offset: number, value: string, typing = false) =>
	({
		type: "setProp",
		id: offsetNodeId(offset),
		name: "label",
		value,
		typing,
	}) as const;

describe("editorReducer", () => {
	it("opens the story of the loaded file with an empty history", () => {
		const session = run();
		expect(session.root).toBe(loaded.stories[0]?.root);
		expect(session.undo).toEqual([]);
		expect(isDirty(session)).toBe(false);
	});

	it("shows why a story cannot be opened", () => {
		const state = [
			{ type: "open", storyId } as const,
			{
				type: "opened",
				storyId,
				exportName: "Other",
				result: {
					file: loaded,
					unsupported: [
						{
							exportName: "Other",
							reason: "no render",
							board: { position: { x: 0, y: 0 } },
						},
					],
				},
			} as const,
		].reduce<EditorState>(editorReducer, closedEditor);
		expect(state).toEqual({
			phase: "unavailable",
			storyId,
			reason: "no render",
		});
	});

	it("ignores a read that answers a story the editor no longer opens", () => {
		const state = [
			{ type: "open", storyId } as const,
			{ type: "open", storyId: "mocks-other--default" } as const,
			{
				type: "opened",
				storyId,
				exportName: "Default",
				result: { file: loaded, unsupported: [] },
			} as const,
		].reduce<EditorState>(editorReducer, closedEditor);
		expect(state).toEqual({
			phase: "opening",
			storyId: "mocks-other--default",
		});
	});

	it("discards the edits back to the loaded story with an empty history", () => {
		const discarded = run(setLabel(200, "Next"), { type: "discard" });
		expect(discarded.root).toBe(loaded.stories[0]?.root);
		expect(discarded.undo).toEqual([]);
		expect(discarded.redo).toEqual([]);
		expect(isDirty(discarded)).toBe(false);
	});

	it("undoes and redoes edits, and drops the redo steps on a new edit", () => {
		const edited = run(setLabel(200, "Next"), setLabel(300, "Help"));
		expect(labels(edited.root)).toEqual(["Next", "Help"]);
		expect(isDirty(edited)).toBe(true);

		const undone = editorReducer(
			{ phase: "editing", session: edited },
			{ type: "undo" },
		);
		if (undone.phase !== "editing") throw new Error("not editing");
		expect(labels(undone.session.root)).toEqual(["Next", "Forgot password"]);

		const redone = editorReducer(undone, { type: "redo" });
		if (redone.phase !== "editing") throw new Error("not editing");
		expect(labels(redone.session.root)).toEqual(["Next", "Help"]);

		const branched = editorReducer(undone, setLabel(300, "Reset"));
		if (branched.phase !== "editing") throw new Error("not editing");
		expect(editorReducer(branched, { type: "redo" })).toBe(branched);
	});

	it("keeps the order of the props when one of them changes", () => {
		const session = run(
			{
				type: "setProp",
				id: offsetNodeId(200),
				name: "variant",
				value: "danger",
				typing: false,
			},
			setLabel(200, "Next"),
		);
		const continueButton = findNode(session.root, offsetNodeId(200));
		expect(
			continueButton?.kind === "element" && Object.keys(continueButton.props),
		).toEqual(["label", "variant"]);
	});

	it("puts the keystrokes of one text field into one undo step", () => {
		const typed = run(
			setLabel(200, "N", true),
			setLabel(200, "Ne", true),
			setLabel(200, "Nex", true),
			setLabel(200, "Next", true),
		);
		expect(typed.undo).toHaveLength(1);
		const undone = run(setLabel(200, "N", true), setLabel(200, "Next", true), {
			type: "undo",
		});
		expect(labels(undone.root)).toEqual(["Continue", "Forgot password"]);
	});

	it("starts a new undo step when typing moves to another field or ends", () => {
		const session = run(
			setLabel(200, "Next", true),
			setLabel(300, "Help", true),
			{ type: "endTyping" },
			setLabel(300, "Help me", true),
		);
		expect(session.undo).toHaveLength(3);
	});

	it("keeps the selection and the undo history across a save that renumbers the ids", () => {
		const inserted: Node = {
			kind: "element",
			id: temporaryNodeId("title"),
			component: "Text",
			importPath: "./src/components/Text.tsx",
			props: {},
			children: [
				{ kind: "text", id: temporaryNodeId("title-text"), value: "Hi" },
			],
		};
		const beforeSave = run(
			setLabel(200, "Next"),
			{ type: "insert", node: inserted, parentId: offsetNodeId(100), index: 0 },
			{ type: "select", id: offsetNodeId(300) },
			{ type: "saveStarted", storyId },
		);
		const savedFile = fileOf(
			"after",
			stack(150, [
				{
					...inserted,
					id: offsetNodeId(160),
					children: [{ kind: "text", id: offsetNodeId(170), value: "Hi" }],
				},
				button(250, "Next"),
				button(350, "Forgot password"),
			]),
		);
		const afterSave = editorReducer(
			{ phase: "editing", session: beforeSave },
			{ type: "saved", storyId, file: savedFile },
		);
		if (afterSave.phase !== "editing") throw new Error("not editing");
		const session = afterSave.session;
		expect(session.status).toEqual({ kind: "idle" });
		expect(isDirty(session)).toBe(false);
		expect(session.selection).toBe(offsetNodeId(350));
		expect(session.undo).toHaveLength(2);

		const undone = editorReducer(afterSave, { type: "undo" });
		if (undone.phase !== "editing") throw new Error("not editing");
		expect(undone.session.root.id).toBe(offsetNodeId(150));
		expect(labels(undone.session.root)).toEqual(["Next", "Forgot password"]);
		expect(undone.session.selection).toBe(offsetNodeId(350));
		expect(findNode(undone.session.root, offsetNodeId(250))).toBeDefined();
	});

	it("gives a node that undo brings back after a save an id no saved node has", () => {
		const removed = run(
			{ type: "remove", id: offsetNodeId(200) },
			{ type: "saveStarted", storyId },
		);
		const savedFile = fileOf(
			"after",
			stack(100, [button(180, "Forgot password")]),
		);
		const restored = [
			{ type: "saved", storyId, file: savedFile } as const,
			{ type: "undo" } as const,
		].reduce<EditorState>(editorReducer, {
			phase: "editing",
			session: removed,
		});
		if (restored.phase !== "editing") throw new Error("not editing");
		const savedIds = new Set(
			[...componentsOf(savedFile.stories[0]?.root as Node)].map(
				(node) => node.id,
			),
		);
		const [continueButton] = restored.session.root.children;
		expect(labels(restored.session.root)).toEqual([
			"Continue",
			"Forgot password",
		]);
		expect(continueButton && savedIds.has(continueButton.id)).toBe(false);
	});

	it("ignores edits while a save is in flight", () => {
		const session = run(
			{ type: "saveStarted", storyId },
			setLabel(200, "Next"),
		);
		expect(labels(session.root)).toEqual(["Continue", "Forgot password"]);
		expect(session.status).toEqual({ kind: "saving" });
	});

	it("keeps the edits and reports a conflict when the file changed on disk", () => {
		const session = run(
			setLabel(200, "Next"),
			{ type: "saveStarted", storyId },
			{ type: "saveConflicted", storyId },
		);
		expect(session.status).toEqual({ kind: "conflict" });
		expect(labels(session.root)).toEqual(["Next", "Forgot password"]);
		expect(session.file).toBe(loaded);
	});

	it("rebases a save onto a file that changed elsewhere, keeping the edits, the selection and the history", () => {
		const beforeSave = run(
			setLabel(200, "Next"),
			{ type: "select", id: offsetNodeId(300) },
			{ type: "saveStarted", storyId },
		);
		const moved = fileOf(
			"moved",
			stack(140, [button(240, "Continue"), button(340, "Forgot password")]),
			{ x: 80, y: 40 },
		);
		const rebased = editorReducer(
			{ phase: "editing", session: beforeSave },
			{ type: "rebase", storyId, file: moved },
		);
		if (rebased.phase !== "editing") throw new Error("not editing");
		expect(rebased.session.status).toEqual({ kind: "saving" });
		expect(rebased.session.selection).toBe(offsetNodeId(340));
		expect(fileToSave(rebased.session)).toEqual(
			fileOf(
				"moved",
				stack(140, [button(240, "Next"), button(340, "Forgot password")]),
				{ x: 80, y: 40 },
			),
		);

		const saved = editorReducer(rebased, {
			type: "saved",
			storyId,
			file: fileOf(
				"saved",
				stack(150, [button(250, "Next"), button(350, "Forgot password")]),
				{ x: 80, y: 40 },
			),
		});
		if (saved.phase !== "editing") throw new Error("not editing");
		expect(saved.session.status).toEqual({ kind: "idle" });
		expect(isDirty(saved.session)).toBe(false);
		expect(saved.session.selection).toBe(offsetNodeId(350));
		const undone = editorReducer(saved, { type: "undo" });
		if (undone.phase !== "editing") throw new Error("not editing");
		expect(undone.session.root).toEqual(
			stack(150, [button(250, "Continue"), button(350, "Forgot password")]),
		);
	});

	it("reports a conflict and keeps the edits when the edited story itself changed on disk", () => {
		const beforeSave = run(setLabel(200, "Next"), {
			type: "saveStarted",
			storyId,
		});
		const changed = fileOf(
			"changed",
			stack(100, [button(200, "Sign in"), button(300, "Forgot password")]),
		);
		const rebased = editorReducer(
			{ phase: "editing", session: beforeSave },
			{ type: "rebase", storyId, file: changed },
		);
		if (rebased.phase !== "editing") throw new Error("not editing");
		expect(rebased.session.status).toEqual({ kind: "conflict" });
		expect(rebased.session.file).toBe(loaded);
		expect(labels(rebased.session.root)).toEqual(["Next", "Forgot password"]);
	});
});
