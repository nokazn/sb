import { modules } from "virtual:mock-editor/components";
import {
	type ComponentType,
	type CSSProperties,
	createElement,
	Fragment,
	type PointerEvent,
	type ReactNode,
	useEffect,
	useRef,
	useState,
} from "react";
import { createPortal } from "react-dom";
import { addons } from "storybook/preview-api";
import {
	type CanvasCommand,
	type CanvasState,
	canvasCommandEvent,
	canvasReadyEvent,
	canvasStateEvent,
	nodeKeyPrefix,
	paletteDragType,
} from "../canvas-protocol.ts";
import type { Node as MockNode, NodeId } from "../model.ts";
import { call } from "../protocol.ts";
import { componentsOf } from "../tree.ts";
import { type DomMap, domNodesByKey } from "./fiber.ts";
import { boundsOf, type DropTarget, dropTargetAt, nodeAt } from "./geometry.ts";

const chipStyle: CSSProperties = {
	border: "1px dashed #94a3b8",
	background: "#f1f5f9",
	color: "#334155",
	padding: "2px 4px",
	font: "11px ui-monospace, monospace",
	whiteSpace: "pre-wrap",
};

const isComponent = (
	value: unknown,
): value is ComponentType<Record<string, unknown>> =>
	typeof value === "function" ||
	(typeof value === "object" && value !== null && "$$typeof" in value);

type Module = Readonly<Record<string, unknown>>;

const moduleKey = (importPath: string) => `/${importPath.replace(/^\.\//, "")}`;

const loadedModules = new Map<string, Module>();

const loadPlacedModules = (root: MockNode) =>
	Promise.all(
		[...componentsOf(root)].map(async ({ importPath }) => {
			const load = modules[moduleKey(importPath)];
			if (load && !loadedModules.has(importPath))
				loadedModules.set(importPath, await load());
		}),
	);

function renderNode(node: MockNode): ReactNode {
	const key = `${nodeKeyPrefix}${node.id}`;
	switch (node.kind) {
		case "text":
			return <Fragment key={key}>{node.value}</Fragment>;
		case "opaque":
			return (
				<code key={key} style={chipStyle}>
					{node.source}
				</code>
			);
		case "element": {
			const component = loadedModules.get(node.importPath)?.[node.component];
			if (!isComponent(component))
				return (
					<code key={key} style={chipStyle}>
						{`<${node.component}> is not exported by ${node.importPath}`}
					</code>
				);
			const props: Record<string, unknown> = { key };
			for (const [name, value] of Object.entries(node.props))
				if (value.kind === "literal") props[name] = value.value;
			if (node.children.length > 0)
				props.children = node.children.map(renderNode);
			return createElement(component, props);
		}
	}
}

const send = (command: CanvasCommand) =>
	addons.getChannel().emit(canvasCommandEvent, JSON.stringify(command));

const mapOf = (): DomMap => {
	const root = document.getElementById("storybook-root");
	return root ? domNodesByKey(root, nodeKeyPrefix) : new Map();
};

function place(element: HTMLElement | null, rect: DOMRect | null) {
	if (!element) return;
	element.style.display = rect ? "block" : "none";
	if (!rect) return;
	element.style.left = `${rect.left}px`;
	element.style.top = `${rect.top}px`;
	element.style.width = `${rect.width}px`;
	element.style.height = `${rect.height}px`;
}

const boxStyle = (extra: CSSProperties): CSSProperties => ({
	position: "fixed",
	pointerEvents: "none",
	boxSizing: "border-box",
	display: "none",
	...extra,
});

/** Pointer travel, in px, before a press on a node turns into moving it. */
const dragThreshold = 4;

type Gesture = {
	hover: NodeId | null;
	drop: DropTarget | null;
	press: { x: number; y: number; id: NodeId | null } | null;
	moving: NodeId | null;
};

/**
 * A transparent pane over the canvas: it takes the pointer, so clicks select nodes instead of
 * reaching the components, and draws the selection, the hover and the drop position.
 */
function Overlay({ state }: { state: CanvasState }) {
	const overlay = useRef<HTMLDivElement>(null);
	const hoverBox = useRef<HTMLDivElement>(null);
	const selectionBox = useRef<HTMLDivElement>(null);
	const parentBox = useRef<HTMLDivElement>(null);
	const dropLine = useRef<HTMLDivElement>(null);
	const latest = useRef(state);
	latest.current = state;
	const gesture = useRef<Gesture>({
		hover: null,
		drop: null,
		press: null,
		moving: null,
	});

	useEffect(() => {
		let frame = 0;
		const paint = () => {
			const map = mapOf();
			const { hover, drop } = gesture.current;
			const { selection } = latest.current;
			place(
				selectionBox.current,
				selection ? boundsOf(map.get(selection)) : null,
			);
			place(
				hoverBox.current,
				hover && hover !== selection ? boundsOf(map.get(hover)) : null,
			);
			place(parentBox.current, drop?.parentBox ?? null);
			place(dropLine.current, drop?.line ?? null);
			frame = requestAnimationFrame(paint);
		};
		paint();
		const onKeyDown = (event: KeyboardEvent) => {
			const { selection, root } = latest.current;
			const modifier = event.metaKey || event.ctrlKey;
			if (
				(event.key === "Delete" || event.key === "Backspace") &&
				selection &&
				selection !== root.id
			) {
				event.preventDefault();
				send({ type: "remove", id: selection });
			} else if (modifier && event.key.toLowerCase() === "z") {
				event.preventDefault();
				send({ type: event.shiftKey ? "redo" : "undo" });
			}
		};
		window.addEventListener("keydown", onKeyDown);
		return () => {
			cancelAnimationFrame(frame);
			window.removeEventListener("keydown", onKeyDown);
		};
	}, []);

	const dropAt = (event: { clientX: number; clientY: number }) =>
		overlay.current
			? dropTargetAt(
					latest.current.root,
					latest.current.containers,
					mapOf(),
					{ x: event.clientX, y: event.clientY },
					overlay.current,
					gesture.current.moving ?? undefined,
				)
			: null;

	const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
		if (event.button !== 0 || !overlay.current) return;
		const id = nodeAt(mapOf(), event.clientX, event.clientY, overlay.current);
		gesture.current.press = { x: event.clientX, y: event.clientY, id };
		overlay.current.setPointerCapture(event.pointerId);
		send({ type: "select", id });
	};

	const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
		const current = gesture.current;
		if (!current.press) {
			current.hover = overlay.current
				? nodeAt(mapOf(), event.clientX, event.clientY, overlay.current)
				: null;
			return;
		}
		const { press } = current;
		if (
			!current.moving &&
			press.id &&
			press.id !== latest.current.root.id &&
			Math.hypot(event.clientX - press.x, event.clientY - press.y) >
				dragThreshold
		)
			current.moving = press.id;
		if (current.moving) current.drop = dropAt(event);
	};

	const onPointerUp = () => {
		const { moving, drop } = gesture.current;
		if (moving && drop)
			send({
				type: "move",
				id: moving,
				parentId: drop.parentId,
				index: drop.index,
			});
		gesture.current = {
			...gesture.current,
			press: null,
			moving: null,
			drop: null,
		};
	};

	return (
		<div
			ref={overlay}
			data-mock-editor-overlay
			role="application"
			aria-label="Mock editor canvas"
			style={{ position: "fixed", inset: 0, zIndex: 2147483646 }}
			onPointerDown={onPointerDown}
			onPointerMove={onPointerMove}
			onPointerUp={onPointerUp}
			onPointerLeave={() => {
				gesture.current.hover = null;
			}}
			onDragOver={(event) => {
				if (!event.dataTransfer.types.includes(paletteDragType)) return;
				event.preventDefault();
				event.dataTransfer.dropEffect = "copy";
				gesture.current.drop = dropAt(event);
			}}
			onDragLeave={() => {
				gesture.current.drop = null;
			}}
			onDrop={(event) => {
				event.preventDefault();
				const component = event.dataTransfer.getData(paletteDragType);
				const { drop } = gesture.current;
				if (component && drop)
					send({
						type: "insertComponent",
						component,
						parentId: drop.parentId,
						index: drop.index,
					});
				gesture.current.drop = null;
			}}
		>
			<div ref={hoverBox} style={boxStyle({ border: "1px dashed #60a5fa" })} />
			<div
				ref={selectionBox}
				data-mock-editor-selection
				style={boxStyle({ border: "2px solid #2563eb" })}
			/>
			<div
				ref={parentBox}
				style={boxStyle({
					border: "1px dashed #f97316",
					background: "#f9731611",
				})}
			/>
			<div ref={dropLine} style={boxStyle({ background: "#f97316" })} />
		</div>
	);
}

/** Every class of the tree's `className` literals once, in a stable order. */
function classesOf(root: MockNode): string[] {
	const classes = new Set<string>();
	for (const { props } of componentsOf(root)) {
		const className = props.className;
		if (className?.kind === "literal" && typeof className.value === "string")
			for (const part of className.value.split(/\s+/))
				if (part !== "") classes.add(part);
	}
	return [...classes].toSorted();
}

/**
 * The CSS of the tree's classes, from the project's Tailwind. A class picked in the editor has no
 * CSS until the saved file reaches Tailwind's own build, and the classes already in that build are
 * compiled again so that this sheet, which comes later, keeps Tailwind's order among them.
 */
function ClassCss({ classes }: { classes: string }) {
	const [css, setCss] = useState("");
	useEffect(() => {
		if (classes === "") {
			setCss("");
			return;
		}
		let current = true;
		call(addons.getChannel(), "classCss", { classes: classes.split(" ") }).then(
			(result) => {
				if (current) setCss(result.css);
			},
			(error: unknown) => {
				if (current)
					console.error(`The mock editor could not compile ${classes}`, error);
			},
		);
		return () => {
			current = false;
		};
	}, [classes]);
	return createPortal(
		<style data-mock-editor-classes>{css}</style>,
		document.head,
	);
}

/** Renders the Manager's tree for a story with the real components, in place of its render. */
export function MockCanvas({ storyId }: { storyId: string }) {
	const [state, setState] = useState<CanvasState | null>(null);
	useEffect(() => {
		const channel = addons.getChannel();
		let latest: CanvasState | undefined;
		const onState = (json: string) => {
			const next = JSON.parse(json) as CanvasState;
			if (next.storyId !== storyId) return;
			latest = next;
			void loadPlacedModules(next.root).then(() => {
				if (latest === next) setState(next);
			});
		};
		channel.on(canvasStateEvent, onState);
		channel.emit(canvasReadyEvent, storyId);
		return () => channel.off(canvasStateEvent, onState);
	}, [storyId]);
	if (!state)
		return <p style={{ font: "12px sans-serif" }}>Loading the editor…</p>;
	return (
		<>
			{renderNode(state.root)}
			{state.tailwind && <ClassCss classes={classesOf(state.root).join(" ")} />}
			{createPortal(<Overlay state={state} />, document.body)}
		</>
	);
}
