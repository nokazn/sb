import type { ReactNode } from "react";
import { joinClassNames } from "./class-names.ts";

export type CardProps = {
	title: string;
	elevated?: boolean;
	children?: ReactNode;
	/** Tailwind classes that override the card's own look. */
	className?: string;
};

export function Card({
	title,
	elevated = false,
	children,
	className,
}: CardProps) {
	return (
		<section
			className={joinClassNames("card", elevated && "card-elevated", className)}
		>
			<h3 className="card-title">{title}</h3>
			{children}
		</section>
	);
}
