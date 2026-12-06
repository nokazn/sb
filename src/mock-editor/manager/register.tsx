/** @jsxRuntime automatic */
import { useCallback, useEffect } from "react";
import {
	AddonPanel,
	Button,
	ToggleButton,
} from "storybook/internal/components";
import {
	addons,
	type HashEntry,
	type StoryEntry as IndexStoryEntry,
	types,
	useGlobals,
	useParameter,
	useStorybookApi,
	useStorybookState,
} from "storybook/manager-api";
import {
	type EditorParameter,
	editGlobal,
	editorParameter,
	type OpenStoryRequest,
} from "../canvas-protocol.ts";
import { isWritablePath, mockNamePattern } from "../protocol.ts";
import { type EditorState, isDirty } from "../session.ts";
import {
	type Controller,
	createController,
	type StoryEntry,
} from "./controller.ts";
import { EditorPanel, useControllerState } from "./panel.tsx";

const addonId = "mock-editor";
const panelId = `${addonId}/panel`;
const discardQuestion = "Discard the unsaved changes?";

const hasUnsavedEdits = (editor: EditorState) =>
	editor.phase === "editing" && isDirty(editor.session);

/** A name for a copy of a story: the last part of its title and its export, such as `ButtonDanger`. */
const suggestedName = (title: string, exportName: string) =>
	`${title.split("/").at(-1) ?? ""}${exportName}`.replace(/[^A-Za-z0-9]/g, "");

const isRequestedStory =
	(request: OpenStoryRequest) =>
	(entry: HashEntry): entry is IndexStoryEntry =>
		entry.type === "story" &&
		entry.subtype === "story" &&
		entry.importPath === request.importPath &&
		entry.exportName === request.exportName;

/**
 * The toolbar button. The edit global it toggles is what the Preview decorator reads; this
 * component keeps the Manager's session in step with that global and with the current story.
 * Unsaved edits are dropped only by this button, after asking. Leaving the story keeps them, and
 * coming back to it resumes editing. A story the Preview asks for, such as a frame on the board,
 * is shown once Storybook's index has it.
 */
function EditButton({ controller }: { controller: Controller }) {
	const api = useStorybookApi();
	const { storyId, index } = useStorybookState();
	const [globals, updateGlobals] = useGlobals();
	const { disable } = useParameter<EditorParameter>(editorParameter, {});
	const { catalog, editor, pendingOpen, sourceCheck } =
		useControllerState(controller);
	const entry = api.getCurrentStoryData();
	const importPath = entry?.type === "story" ? entry.importPath : undefined;
	const exportName = entry?.type === "story" ? entry.exportName : undefined;
	const writable =
		catalog.kind === "loaded" &&
		importPath !== undefined &&
		isWritablePath(importPath, catalog.catalog.writableDirectories);
	const copyable =
		entry?.type === "story" &&
		entry.prepared &&
		!disable &&
		catalog.kind === "loaded" &&
		importPath !== undefined &&
		exportName !== undefined &&
		!writable;
	const on = globals[editGlobal] === true;
	const startEditing = useCallback(
		(story: StoryEntry) => {
			void controller.open(story);
			api.setSelectedPanel(panelId);
			api.togglePanel(true);
		},
		[api, controller],
	);
	const openStoryId =
		editor.phase === "closed"
			? undefined
			: editor.phase === "editing"
				? editor.session.storyId
				: editor.storyId;

	const unsaved = hasUnsavedEdits(editor);

	/** Open `story` in the editor, after asking to drop the unsaved edits of another story. */
	const beginEditing = useCallback(
		(story: StoryEntry) => {
			if (
				hasUnsavedEdits(controller.getState().editor) &&
				!window.confirm(discardQuestion)
			)
				return;
			startEditing(story);
			updateGlobals({ [editGlobal]: true });
		},
		[controller, startEditing, updateGlobals],
	);

	const target = pendingOpen
		? Object.values(index ?? {}).find(isRequestedStory(pendingOpen))
		: undefined;

	useEffect(() => {
		if (!pendingOpen || !target) return;
		if (target.id !== storyId) {
			api.selectStory(target.id);
			return;
		}
		controller.openHandled();
		if (!pendingOpen.edit) return;
		if (openStoryId === storyId) updateGlobals({ [editGlobal]: true });
		else
			beginEditing({
				storyId,
				importPath: target.importPath,
				exportName: target.exportName,
			});
	}, [
		pendingOpen,
		target,
		storyId,
		openStoryId,
		api,
		controller,
		beginEditing,
		updateGlobals,
	]);

	useEffect(() => {
		if (target) return;
		const turnOff = () => updateGlobals({ [editGlobal]: false });
		if (!on) {
			if (unsaved) {
				if (openStoryId === storyId) updateGlobals({ [editGlobal]: true });
			} else if (editor.phase === "editing") controller.close();
			return;
		}
		if (catalog.kind !== "loaded") return;
		if (openStoryId === storyId) {
			if (editor.phase === "unavailable") turnOff();
			return;
		}
		if (openStoryId === undefined && writable && importPath && exportName)
			startEditing({ storyId, importPath, exportName });
		else turnOff();
	}, [
		target,
		startEditing,
		on,
		catalog.kind,
		openStoryId,
		storyId,
		importPath,
		exportName,
		editor.phase,
		unsaved,
		writable,
		controller,
		updateGlobals,
	]);

	useEffect(() => {
		if (copyable && sourceCheck?.storyId !== storyId)
			void controller.checkSource({ storyId, importPath, exportName });
	}, [
		copyable,
		sourceCheck?.storyId,
		storyId,
		importPath,
		exportName,
		controller,
	]);

	if (disable || !importPath || !exportName) return null;
	const story: StoryEntry = { storyId, importPath, exportName };
	if (copyable) {
		const check = sourceCheck?.storyId === storyId ? sourceCheck.check : null;
		return (
			<Button
				ariaLabel={false}
				data-testid="mock-duplicate"
				disabled={check?.kind !== "supported"}
				tooltip={
					check?.kind === "unsupported"
						? `This story cannot be copied into a mock: ${check.reason}`
						: "Copy this story into a new mock and edit the copy"
				}
				onClick={() => {
					const name = window.prompt(
						"Name of the new mock, in PascalCase",
						suggestedName(entry?.title ?? "", exportName),
					);
					if (name === null) return;
					if (!mockNamePattern.test(name)) {
						window.alert(
							`${name} is not a PascalCase name, such as CheckoutPage.`,
						);
						return;
					}
					void controller.duplicate(name, story).then((failure) => {
						if (failure) window.alert(`The mock was not created: ${failure}`);
					});
				}}
			>
				Duplicate as mock
			</Button>
		);
	}
	if (!writable) return null;
	return (
		<ToggleButton
			pressed={on}
			ariaLabel={false}
			data-testid="mock-edit-toggle"
			onClick={() => {
				if (!on) {
					beginEditing(story);
					return;
				}
				if (unsaved && !window.confirm(discardQuestion)) return;
				controller.dispatch({ type: "discard" });
				updateGlobals({ [editGlobal]: false });
			}}
		>
			{on ? "Done" : "Edit mock"}
		</ToggleButton>
	);
}

addons.register(addonId, () => {
	const controller = createController(addons.getChannel());
	window.addEventListener("beforeunload", (event) => {
		if (hasUnsavedEdits(controller.getState().editor)) event.preventDefault();
	});
	addons.add(`${addonId}/tool`, {
		type: types.TOOL,
		title: "Edit mock",
		match: ({ viewMode }) => viewMode === "story",
		render: () => <EditButton controller={controller} />,
	});
	addons.add(panelId, {
		type: types.PANEL,
		title: "Mock editor",
		render: ({ active }) => (
			<AddonPanel active={active === true}>
				<EditorPanel controller={controller} />
			</AddonPanel>
		),
	});
});
