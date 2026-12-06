import { fileURLToPath } from "node:url";
import type { StorybookConfig } from "@storybook/react-vite";
import tailwindcss from "@tailwindcss/vite";
import type { MockEditorOptions } from "../src/mock-editor/preset.ts";

const mockEditor: MockEditorOptions = {
	writableDirectories: ["mocks"],
	components: ["src/components/**/*.tsx", "!**/*.test.tsx"],
	tailwind: "src/styles.css",
};

const config: StorybookConfig = {
	stories: ["../src/**/*.stories.tsx", "../mocks/**/*.stories.tsx"],
	framework: "@storybook/react-vite",
	addons: [
		{
			name: fileURLToPath(
				new URL("../src/mock-editor/preset.ts", import.meta.url),
			),
			options: mockEditor,
		},
	],
	viteFinal: (viteConfig) => ({
		...viteConfig,
		plugins: [...(viteConfig.plugins ?? []), tailwindcss()],
	}),
};

export default config;
