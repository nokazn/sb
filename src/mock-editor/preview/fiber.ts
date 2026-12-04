/** The DOM nodes each editor node rendered at its top level: no wrapper element is added to find them. */
export type DomMap = ReadonlyMap<string, readonly Node[]>;

type Fiber = {
	readonly key: string | null;
	readonly tag: number;
	readonly stateNode: unknown;
	readonly child: Fiber | null;
	readonly sibling: Fiber | null;
};

const hostComponent = 5;
const hostText = 6;

/**
 * Walk React's committed fiber tree under `container` and collect, for each fiber whose key starts
 * with `keyPrefix`, the outermost host nodes it rendered. This reads React internals (the
 * `__reactContainer$` property of the root container and the fiber fields above); check it when
 * React is upgraded.
 */
export function domNodesByKey(container: Element, keyPrefix: string): DomMap {
	const map = new Map<string, Node[]>();
	const rootKey = Object.keys(container).find((key) =>
		key.startsWith("__reactContainer$"),
	);
	const hostRoot = rootKey
		? (
				container as unknown as Record<
					string,
					{ stateNode: { current: Fiber } }
				>
			)[rootKey]
		: undefined;
	const walk = (
		fiber: Fiber,
		owner: Node[] | undefined,
		collected: boolean,
	) => {
		for (let child = fiber.child; child; child = child.sibling) {
			const isHost = child.tag === hostComponent || child.tag === hostText;
			if (child.key?.startsWith(keyPrefix)) {
				const nodes: Node[] = isHost ? [child.stateNode as Node] : [];
				map.set(child.key.slice(keyPrefix.length), nodes);
				walk(child, nodes, isHost);
			} else if (isHost && owner && !collected) {
				owner.push(child.stateNode as Node);
				walk(child, owner, true);
			} else {
				walk(child, owner, collected);
			}
		}
	};
	if (hostRoot) walk(hostRoot.stateNode.current, undefined, false);
	return map;
}
