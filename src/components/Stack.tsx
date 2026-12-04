import type { ReactNode } from "react";

export type StackProps = {
	/** Main axis of the stack. */
	direction?: "vertical" | "horizontal";
	/** Space between items in px. */
	gap?: number;
	children?: ReactNode;
};

export function Stack({
	direction = "vertical",
	gap = 8,
	children,
}: StackProps) {
	return (
		<div
			className="stack"
			style={{
				display: "flex",
				flexDirection: direction === "vertical" ? "column" : "row",
				gap,
				padding: 8,
			}}
		>
			{children}
		</div>
	);
}
