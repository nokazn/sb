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
import { isDirty } from "../session.ts";
import {
	type Controller,
	createController,
	type StoryEntry,
} from "./controller.ts";
import { EditorPanel, useControllerState } from "./panel.tsx";

const addonId = "mock-editor";
const panelId = `${addonId}/panel`;

/**
 * The toolbar button. The edit global it toggles is what the Preview decorator reads; this
 * component keeps the Manager's session in step with that global and with the current story.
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

	useEffect(() => {
		const turnOff = () => updateGlobals({ [editGlobal]: false });
		if (!on) {
			if (editor.phase === "opening" || editor.phase === "editing")
				controller.close();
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
				if (!on) {
					startEditing(story);
					updateGlobals({ [editGlobal]: true });
					return;
				}
				const unsaved = editor.phase === "editing" && isDirty(editor.session);
				if (!unsaved || window.confirm("Discard the unsaved changes?"))
					updateGlobals({ [editGlobal]: false });
			}}
		>
			{on ? "Done" : "Edit mock"}
		</ToggleButton>
	);
}

addons.register(addonId, () => {
	const controller = createController(addons.getChannel());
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
