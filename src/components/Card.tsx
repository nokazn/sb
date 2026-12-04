import type { ReactNode } from "react";

export type CardProps = {
	title: string;
	elevated?: boolean;
	children?: ReactNode;
};

export function Card({ title, elevated = false, children }: CardProps) {
	return (
		<section
			className="card"
			style={{
				border: "1px solid #cbd5e1",
				borderRadius: 8,
				padding: 12,
				boxShadow: elevated ? "0 2px 8px #0003" : "none",
			}}
		>
			<h3 className="card-title" style={{ margin: "0 0 8px" }}>
				{title}
			</h3>
			{children}
		</section>
	);
}
