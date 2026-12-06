import {
	type ElementNode,
	type Literal,
	type Node,
	type NodeId,
	type PropValue,
	temporaryNodeId,
} from "./model.ts";
import type { CatalogComponent, PropType } from "./protocol.ts";

export function findNode(root: Node, id: NodeId): Node | undefined {
	if (root.id === id) return root;
	if (root.kind !== "element") return undefined;
	for (const child of root.children) {
		const found = findNode(child, id);
		if (found) return found;
	}
	return undefined;
}

export function findParent(
	root: Node,
	id: NodeId,
): { parent: ElementNode; index: number } | undefined {
	if (root.kind !== "element") return undefined;
	const index = root.children.findIndex((child) => child.id === id);
	if (index >= 0) return { parent: root, index };
	for (const child of root.children) {
		const found = findParent(child, id);
		if (found) return found;
	}
	return undefined;
}

export function updateNode<T extends Node>(
	root: T,
	id: NodeId,
	update: (node: Node) => Node,
): T {
	if (root.id === id) return update(root) as T;
	if (root.kind !== "element") return root;
	return {
		...root,
		children: root.children.map((child) => updateNode(child, id, update)),
	};
}

export function removeNode<T extends Node>(root: T, id: NodeId): T {
	if (root.kind !== "element") return root;
	return {
		...root,
		children: root.children
			.filter((child) => child.id !== id)
			.map((child) => removeNode(child, id)),
	};
}

export function insertNode<T extends Node>(
	root: T,
	parentId: NodeId,
	index: number,
	node: Node,
): T {
	return updateNode(root, parentId, (parent) =>
		parent.kind === "element"
			? { ...parent, children: parent.children.toSpliced(index, 0, node) }
			: parent,
	);
}

/**
 * Move `id` to `index` among the children of `parentId`, where `index` counts the children as they
 * are before the move. A move into the node itself or its own subtree leaves the tree unchanged.
 */
export function moveNode<T extends Node>(
	root: T,
	id: NodeId,
	parentId: NodeId,
	index: number,
): T {
	const node = findNode(root, id);
	const from = findParent(root, id);
	if (!node || !from || findNode(node, parentId)) return root;
	const target =
		from.parent.id === parentId && from.index < index ? index - 1 : index;
	if (from.parent.id === parentId && from.index === target) return root;
	return insertNode(removeNode(root, id), parentId, target, node);
}

export function* componentsOf(node: Node): Generator<ElementNode> {
	if (node.kind !== "element") return;
	yield node;
	for (const child of node.children) yield* componentsOf(child);
}

const samePropValue = (left: PropValue, right: PropValue | undefined) =>
	left.kind === "literal"
		? right?.kind === "literal" && left.value === right.value
		: right?.kind === "opaque";

/**
 * Pair the ids of two trees with the same structure, such as the tree sent to a save and the tree
 * read back from the saved file. Opaque code is not compared, because a formatter may rewrite it.
 * Returns undefined when the structures differ.
 */
export function matchNodeIds(
	before: Node,
	after: Node,
): Map<NodeId, NodeId> | undefined {
	const pairs = new Map<NodeId, NodeId>();
	const visit = (left: Node, right: Node): boolean => {
		pairs.set(left.id, right.id);
		switch (left.kind) {
			case "opaque":
				return right.kind === "opaque";
			case "text":
				return right.kind === "text" && left.value === right.value;
			case "element": {
				if (
					right.kind !== "element" ||
					left.component !== right.component ||
					left.importPath !== right.importPath ||
					left.children.length !== right.children.length
				)
					return false;
				const leftProps = Object.entries(left.props);
				if (leftProps.length !== Object.keys(right.props).length) return false;
				return (
					leftProps.every(([name, value]) =>
						samePropValue(value, right.props[name]),
					) &&
					left.children.every((child, index) => {
						const other = right.children[index];
						return other !== undefined && visit(child, other);
					})
				);
			}
		}
	};
	return visit(before, after) ? pairs : undefined;
}

/** Whether the component takes elements as children. */
export const isContainer = (component: CatalogComponent | undefined) =>
	component?.props.some(
		(prop) => prop.name === "children" && prop.type.kind === "node",
	) ?? false;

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
export function elementFromCatalog(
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
