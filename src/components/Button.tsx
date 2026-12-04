const backgrounds = {
	primary: "#2563eb",
	secondary: "#64748b",
	danger: "#dc2626",
} as const;

export type ButtonProps = {
	label: string;
	variant?: keyof typeof backgrounds;
	disabled?: boolean;
	onClick?: () => void;
};

export function Button({
	label,
	variant = "primary",
	disabled = false,
	onClick,
}: ButtonProps) {
	return (
		<button
			type="button"
			className={`button button-${variant}`}
			disabled={disabled}
			onClick={onClick}
			style={{
				background: backgrounds[variant],
				color: "white",
				border: 0,
				borderRadius: 6,
				padding: "6px 12px",
				opacity: disabled ? 0.5 : 1,
			}}
		>
			{label}
		</button>
	);
}
