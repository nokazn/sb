/** @jsxRuntime automatic */
import { useCallback, useEffect } from "react";
import { AddonPanel, ToggleButton } from "storybook/internal/components";
import {
	addons,
	types,
	useGlobals,
	useStorybookApi,
	useStorybookState,
} from "storybook/manager-api";
import { editGlobal } from "../canvas-protocol.ts";
import { isWritablePath } from "../protocol.ts";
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

/**
 * The toolbar button. The edit global it toggles is what the Preview decorator reads; this
 * component keeps the Manager's session in step with that global and with the current story.
 * Unsaved edits are dropped only by this button, after asking. Leaving the story keeps them, and
 * coming back to it resumes editing.
 */
function EditButton({ controller }: { controller: Controller }) {
	const api = useStorybookApi();
	const { storyId } = useStorybookState();
	const [globals, updateGlobals] = useGlobals();
	const { catalog, editor } = useControllerState(controller);
	const entry = api.getCurrentStoryData();
	const importPath = entry?.type === "story" ? entry.importPath : undefined;
	const exportName = entry?.type === "story" ? entry.exportName : undefined;
	const writable =
		catalog.kind === "loaded" &&
		importPath !== undefined &&
		isWritablePath(importPath, catalog.catalog.writableDirectories);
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

	useEffect(() => {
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

	if (!writable || !importPath || !exportName) return null;
	const story: StoryEntry = { storyId, importPath, exportName };
	return (
		<ToggleButton
			pressed={on}
			ariaLabel={false}
			data-testid="mock-edit-toggle"
			onClick={() => {
				if (unsaved && !window.confirm(discardQuestion)) return;
				if (on) {
					controller.dispatch({ type: "discard" });
					updateGlobals({ [editGlobal]: false });
					return;
				}
				startEditing(story);
				updateGlobals({ [editGlobal]: true });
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
