import type { CSSProperties, ReactNode } from "react";
import { joinClassNames } from "./class-names.ts";

export type StackProps = {
	/** Main axis of the stack. */
	direction?: "vertical" | "horizontal";
	/** Space between items in px. A `gap-*` class in `className` overrides it. */
	gap?: number;
	children?: ReactNode;
	/** Tailwind classes that override the stack's own look. */
	className?: string;
};

export function Stack({
	direction = "vertical",
	gap = 8,
	children,
	className,
}: StackProps) {
	return (
		<div
			className={joinClassNames("stack", `stack-${direction}`, className)}
			style={{ "--stack-gap": `${gap}px` } as CSSProperties}
		>
			{children}
		</div>
	);
}
