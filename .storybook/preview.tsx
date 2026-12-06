import type { Decorator, Preview } from "@storybook/react-vite";
import "../src/styles.css";

const themes = {
	light: { background: "#ffffff", color: "#0f172a" },
	dark: { background: "#0f172a", color: "#e2e8f0" },
} as const;

const withTheme: Decorator = (Story, context) => {
	const theme = context.globals.theme === "dark" ? themes.dark : themes.light;
	return (
		<div data-theme={context.globals.theme} style={{ padding: 16, ...theme }}>
			<Story />
		</div>
	);
};

const preview: Preview = {
	decorators: [withTheme],
	initialGlobals: { theme: "light" },
	globalTypes: {
		theme: {
			description: "Color theme",
			toolbar: { title: "Theme", items: ["light", "dark"] },
		},
	},
};

export default preview;
