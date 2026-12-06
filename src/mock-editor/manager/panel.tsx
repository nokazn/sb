/** @jsxRuntime automatic */
import {
	type CSSProperties,
	Fragment,
	type ReactNode,
	useSyncExternalStore,
} from "react";
import { useStorybookState } from "storybook/manager-api";
import { paletteDragType } from "../canvas-protocol.ts";
import type { ElementNode, Literal, Node } from "../model.ts";
import type { CatalogComponent, PropSpec } from "../protocol.ts";
import { isDirty, type Session } from "../session.ts";
import { findNode } from "../tree.ts";
import type { Controller, ManagerState } from "./controller.ts";

export const useControllerState = (controller: Controller): ManagerState =>
	useSyncExternalStore(controller.subscribe, controller.getState);

const styles = {
	panel: { padding: 12, display: "grid", gap: 14, fontSize: 12 },
	row: { display: "flex", gap: 6, alignItems: "center", flexWrap: "wrap" },
	hint: { opacity: 0.65 },
	fields: {
		display: "grid",
		gridTemplateColumns: "max-content minmax(0, 24rem)",
		gap: "6px 10px",
		alignItems: "center",
		marginTop: 6,
	},
} satisfies Record<string, CSSProperties>;

const Message = ({ children }: { children: ReactNode }) => (
	<p style={{ ...styles.panel, margin: 0 }}>{children}</p>
);

export function EditorPanel({ controller }: { controller: Controller }) {
	const { storyId } = useStorybookState();
	const { catalog, editor, pendingOpen, sourceCheck } =
		useControllerState(controller);
	if (pendingOpen)
		return (
			<Message>
				Waiting for Storybook to list {pendingOpen.exportName} in{" "}
				{pendingOpen.importPath}…
			</Message>
		);
	if (catalog.kind === "failed")
		return (
			<Message>
				The mock editor preset did not answer: {catalog.message}
			</Message>
		);
	if (editor.phase === "unavailable" && editor.storyId === storyId)
		return <Message>This story cannot be edited: {editor.reason}</Message>;
	if (editor.phase === "opening" && editor.storyId === storyId)
		return <Message>Loading the mock…</Message>;
	if (
		editor.phase === "editing" &&
		editor.session.storyId !== storyId &&
		isDirty(editor.session)
	)
		return (
			<Message>
				The unsaved changes to {editor.session.exportName} in{" "}
				{editor.session.file.path} are kept. Open that story again to keep
				editing it.
			</Message>
		);
	if (sourceCheck?.storyId === storyId && sourceCheck.check)
		return (
			<Message>
				{sourceCheck.check.kind === "supported"
					? "This story is outside the mock directories. Press “Duplicate as mock” in the toolbar to copy it into a new mock and edit the copy."
					: `This story cannot be copied into a mock: ${sourceCheck.check.reason}`}
			</Message>
		);
	if (
		editor.phase !== "editing" ||
		editor.session.storyId !== storyId ||
		catalog.kind !== "loaded"
	)
		return (
			<Message>
				Press “Edit mock” in the toolbar on a story in{" "}
				{catalog.kind === "loaded"
					? catalog.catalog.writableDirectories.join(", ")
					: "a writable directory"}
				.
			</Message>
		);
	return (
		<SessionPanel
			controller={controller}
			session={editor.session}
			components={catalog.catalog.components}
		/>
	);
}

function statusText(session: Session): string {
	switch (session.status.kind) {
		case "saving":
			return "Saving…";
		case "conflict":
			return "This story changed on disk since it was opened. Reload it to keep editing.";
		case "failed":
			return `Save failed: ${session.status.message}`;
		case "idle":
			return isDirty(session) ? "Unsaved changes" : "Saved";
	}
}

function SessionPanel({
	controller,
	session,
	components,
}: {
	controller: Controller;
	session: Session;
	components: readonly CatalogComponent[];
}) {
	const { dispatch } = controller;
	const saving = session.status.kind === "saving";
	const selected = session.selection
		? findNode(session.root, session.selection)
		: undefined;
	return (
		<div style={styles.panel}>
			<div style={styles.row}>
				<button
					type="button"
					data-testid="mock-save"
					disabled={saving || !isDirty(session)}
					onClick={() => void controller.save()}
				>
					Save
				</button>
				<button
					type="button"
					data-testid="mock-undo"
					disabled={saving || session.undo.length === 0}
					onClick={() => dispatch({ type: "undo" })}
				>
					Undo
				</button>
				<button
					type="button"
					data-testid="mock-redo"
					disabled={saving || session.redo.length === 0}
					onClick={() => dispatch({ type: "redo" })}
				>
					Redo
				</button>
				<button
					type="button"
					data-testid="mock-delete"
					disabled={saving || !selected || selected.id === session.root.id}
					onClick={() =>
						selected && dispatch({ type: "remove", id: selected.id })
					}
				>
					Delete
				</button>
				<span data-testid="mock-status" style={styles.hint}>
					{statusText(session)}
				</span>
				{session.status.kind === "conflict" && (
					<button
						type="button"
						onClick={() =>
							void controller.open({
								storyId: session.storyId,
								importPath: session.file.path,
								exportName: session.exportName,
							})
						}
					>
						Reload from file
					</button>
				)}
			</div>
			<section>
				<strong>Components</strong>{" "}
				<span style={styles.hint}>
					drag onto the canvas, or click to insert at the selection
				</span>
				<div style={{ ...styles.row, marginTop: 6 }}>
					{components.map(({ name }) => (
						<button
							key={name}
							type="button"
							draggable
							data-palette={name}
							onDragStart={(event) => {
								event.dataTransfer.setData(paletteDragType, name);
								event.dataTransfer.effectAllowed = "copy";
							}}
							onClick={() => controller.insertComponent(name)}
						>
							{name}
						</button>
					))}
				</div>
			</section>
			<section>
				<strong>Props</strong>{" "}
				{selected ? (
					<code data-testid="mock-selection">{describe(selected)}</code>
				) : (
					<span style={styles.hint}>select a node on the canvas</span>
				)}
				{selected?.kind === "element" && (
					<PropsForm
						node={selected}
						component={components.find(
							({ name }) => name === selected.component,
						)}
						controller={controller}
					/>
				)}
				{selected?.kind === "opaque" && (
					<pre style={styles.hint}>
						{selected.source}
						{"\n"}This code is outside what the editor can change. It can be
						moved or deleted.
					</pre>
				)}
			</section>
		</div>
	);
}

function describe(node: Node): string {
	if (node.kind === "text") return JSON.stringify(node.value);
	if (node.kind === "opaque") return "expression";
	const label = Object.values(node.props).find(
		(prop) => prop.kind === "literal" && typeof prop.value === "string",
	);
	const [text] = node.children;
	const caption =
		label?.kind === "literal"
			? label.value
			: text?.kind === "text"
				? text.value
				: undefined;
	return caption === undefined
		? `<${node.component}>`
		: `<${node.component}> ${caption}`;
}

/** The text of an element whose children are at most one text, or undefined for other children. */
function textOf(node: ElementNode): string | undefined {
	const [first, ...rest] = node.children;
	if (rest.length > 0) return undefined;
	if (first === undefined) {
		const prop = node.props.children;
		return prop?.kind === "literal" ? String(prop.value) : "";
	}
	return first.kind === "text" ? first.value : undefined;
}

function PropsForm({
	node,
	component,
	controller,
}: {
	node: ElementNode;
	component: CatalogComponent | undefined;
	controller: Controller;
}) {
	const fields =
		component?.props.filter(
			({ type }) => type.kind !== "node" && type.kind !== "unsupported",
		) ?? [];
	return (
		<div style={styles.fields}>
			{fields.map((spec) => (
				<Fragment key={spec.name}>
					<label htmlFor={`mock-prop-${spec.name}`}>
						{spec.name}
						{spec.required ? " *" : ""}
					</label>
					<PropField spec={spec} node={node} controller={controller} />
				</Fragment>
			))}
		</div>
	);
}

function PropField({
	spec,
	node,
	controller,
}: {
	spec: PropSpec;
	node: ElementNode;
	controller: Controller;
}) {
	const { dispatch } = controller;
	const id = `mock-prop-${spec.name}`;
	const endTyping = () => dispatch({ type: "endTyping" });
	const set = (value: Literal | undefined, typing = false) =>
		dispatch({ type: "setProp", id: node.id, name: spec.name, value, typing });
	const current = node.props[spec.name];

	if (spec.name === "children" && spec.type.kind === "string") {
		const text = textOf(node);
		if (text === undefined)
			return <span style={styles.hint}>(mixed children)</span>;
		return (
			<input
				id={id}
				data-prop={spec.name}
				value={text}
				onChange={(event) =>
					dispatch({
						type: "setText",
						id: node.id,
						value: event.target.value,
						typing: true,
					})
				}
				onBlur={endTyping}
			/>
		);
	}
	if (current?.kind === "opaque")
		return (
			<code title="An expression, read-only in the editor">
				{current.source}
			</code>
		);
	const value = current?.value;
	switch (spec.type.kind) {
		case "string":
			return (
				<input
					id={id}
					data-prop={spec.name}
					value={value === undefined ? "" : String(value)}
					onChange={(event) => set(event.target.value, true)}
					onBlur={endTyping}
				/>
			);
		case "number":
			return (
				<input
					id={id}
					data-prop={spec.name}
					type="number"
					value={typeof value === "number" ? value : ""}
					onChange={(event) =>
						set(
							event.target.value === ""
								? spec.required
									? 0
									: undefined
								: Number(event.target.value),
							true,
						)
					}
					onBlur={endTyping}
				/>
			);
		case "boolean":
			return (
				<input
					id={id}
					data-prop={spec.name}
					type="checkbox"
					checked={value === true}
					onChange={(event) =>
						set(event.target.checked || (spec.required ? false : undefined))
					}
				/>
			);
		case "enum":
			return (
				<select
					id={id}
					data-prop={spec.name}
					value={value === undefined ? "" : String(value)}
					onChange={(event) => set(event.target.value || undefined)}
				>
					{!spec.required && <option value="">(default)</option>}
					{spec.type.values.map((option) => (
						<option key={option} value={option}>
							{option}
						</option>
					))}
				</select>
			);
		default:
			return null;
	}
}
