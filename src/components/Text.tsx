import { joinClassNames } from "./class-names.ts";

export type TextProps = {
	children: string;
	size?: "sm" | "md" | "lg";
	/** Tailwind classes that override the text's own look. */
	className?: string;
};

export function Text({ children, size = "md", className }: TextProps) {
	return (
		<p className={joinClassNames("text", `text-size-${size}`, className)}>
			{children}
		</p>
	);
}
