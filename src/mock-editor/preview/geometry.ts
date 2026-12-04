import type { ElementNode, Node as MockNode, NodeId } from "../model.ts";
import { findNode, findParent } from "../tree.ts";
import type { DomMap } from "./fiber.ts";

export type Axis = "x" | "y";

export type DropTarget = {
	readonly parentId: NodeId;
	readonly index: number;
	/** The insertion line between siblings, and the box of the receiving parent. */
	readonly line: DOMRect;
	readonly parentBox: DOMRect | null;
};

/** Pointer distance from a node's edge, in px, that inserts beside the node instead of into it. */
const edgeSize = 6;

export function boundsOf(nodes: readonly Node[] | undefined): DOMRect | null {
	let bounds: DOMRect | null = null;
	for (const node of nodes ?? []) {
		const rect =
			node instanceof Element ? node.getBoundingClientRect() : rangeRect(node);
		if (rect.width === 0 && rect.height === 0) continue;
		bounds = bounds
			? union(bounds, rect)
			: new DOMRect(rect.x, rect.y, rect.width, rect.height);
	}
	return bounds;
}

const rangeRect = (node: Node) => {
	const range = document.createRange();
	range.selectNodeContents(node);
	return range.getBoundingClientRect();
};

const union = (left: DOMRect, right: DOMRect) => {
	const x = Math.min(left.left, right.left);
	const y = Math.min(left.top, right.top);
	return new DOMRect(
		x,
		y,
		Math.max(left.right, right.right) - x,
		Math.max(left.bottom, right.bottom) - y,
	);
};

/** The id of the deepest editor node under a point, looking through the overlay. */
export function nodeAt(
	map: DomMap,
	x: number,
	y: number,
	overlay: Element,
): NodeId | null {
	const owners = new Map<Node, string>();
	for (const [id, nodes] of map) for (const node of nodes) owners.set(node, id);
	const target = document
		.elementsFromPoint(x, y)
		.find((element) => !overlay.contains(element));
	for (let node: Node | null = target ?? null; node; node = node.parentNode) {
		const id = owners.get(node);
		if (id !== undefined) return id as NodeId;
	}
	return null;
}

/** The main axis of the box that lays out a parent's children, from its computed style. */
function axisOf(map: DomMap, parent: ElementNode): Axis {
	const firstChild = parent.children
		.map((child) => map.get(child.id)?.[0])
		.find((node) => node !== undefined);
	let box: Element | null = firstChild
		? firstChild.parentElement
		: ((map.get(parent.id)?.[0] as Element | undefined) ?? null);
	while (box && getComputedStyle(box).display === "contents")
		box = box.parentElement;
	if (!box) return "y";
	const style = getComputedStyle(box);
	return style.display.includes("flex") && style.flexDirection.startsWith("row")
		? "x"
		: "y";
}

function slot(
	map: DomMap,
	parent: ElementNode,
	index: number,
	axis: Axis,
): DropTarget {
	const rects = parent.children.map((child) => boundsOf(map.get(child.id)));
	const parentBox = boundsOf(map.get(parent.id));
	const before = rects[index - 1] ?? null;
	const after = rects[index] ?? null;
	const reference = after ?? before ?? parentBox ?? new DOMRect();
	const position =
		axis === "x"
			? before && after
				? (before.right + after.left) / 2
				: after
					? after.left - 3
					: before
						? before.right + 3
						: reference.left + 4
			: before && after
				? (before.bottom + after.top) / 2
				: after
					? after.top - 3
					: before
						? before.bottom + 3
						: reference.top + 4;
	const line =
		axis === "x"
			? new DOMRect(position - 1.5, reference.top, 3, reference.height)
			: new DOMRect(reference.left, position - 1.5, reference.width, 3);
	return { parentId: parent.id, index, line, parentBox };
}

/**
 * Where a drop at a point lands: inside the container under the pointer, ordered along its real
 * flex direction, or beside the node under the pointer when it is no container or the pointer is
 * at its edge. A moved node never lands inside itself.
 */
export function dropTargetAt(
	root: ElementNode,
	containers: readonly string[],
	map: DomMap,
	point: { readonly x: number; readonly y: number },
	overlay: Element,
	moving?: NodeId,
): DropTarget | null {
	const dragged = moving ? findNode(root, moving) : undefined;
	let id: NodeId | null = nodeAt(map, point.x, point.y, overlay) ?? root.id;
	while (id && dragged && findNode(dragged, id))
		id = findParent(root, id)?.parent.id ?? null;
	const node: MockNode | undefined = id ? findNode(root, id) : undefined;
	if (!node) return null;
	const bounds = boundsOf(map.get(node.id));
	const parent = findParent(root, node.id);
	const parentAxis = parent ? axisOf(map, parent.parent) : "y";
	const atEdge =
		parent !== undefined &&
		bounds !== null &&
		(parentAxis === "x"
			? Math.min(point.x - bounds.left, bounds.right - point.x)
			: Math.min(point.y - bounds.top, bounds.bottom - point.y)) < edgeSize;
	if (
		node.kind === "element" &&
		containers.includes(node.component) &&
		node.props.children === undefined &&
		!atEdge
	) {
		const axis = axisOf(map, node);
		const index = node.children.filter((child) => {
			const rect = boundsOf(map.get(child.id));
			return (
				rect !== null &&
				(axis === "x"
					? rect.left + rect.width / 2 < point.x
					: rect.top + rect.height / 2 < point.y)
			);
		}).length;
		return slot(map, node, index, axis);
	}
	if (!parent) return null;
	const after =
		bounds === null ||
		(parentAxis === "x"
			? point.x > bounds.left + bounds.width / 2
			: point.y > bounds.top + bounds.height / 2);
	return slot(map, parent.parent, parent.index + (after ? 1 : 0), parentAxis);
}
