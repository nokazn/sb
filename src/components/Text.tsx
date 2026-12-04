const fontSizes = { sm: 12, md: 14, lg: 20 } as const;

export type TextProps = {
	children: string;
	size?: keyof typeof fontSizes;
};

export function Text({ children, size = "md" }: TextProps) {
	return (
		<p
			className={`text text-${size}`}
			style={{ margin: 0, fontSize: fontSizes[size] }}
		>
			{children}
		</p>
	);
}
