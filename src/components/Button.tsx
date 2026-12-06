import { joinClassNames } from "./class-names.ts";

export type ButtonProps = {
	label: string;
	variant?: "primary" | "secondary" | "danger";
	disabled?: boolean;
	onClick?: () => void;
	/** Tailwind classes that override the button's own look. */
	className?: string;
};

export function Button({
	label,
	variant = "primary",
	disabled = false,
	onClick,
	className,
}: ButtonProps) {
	return (
		<button
			type="button"
			className={joinClassNames("button", `button-${variant}`, className)}
			disabled={disabled}
			onClick={onClick}
		>
			{label}
		</button>
	);
}
