import { defineMain } from "@storybook/react-vite/node";
import tailwindcss from "@tailwindcss/vite";

import { sourceIds } from "../src/react/vite.ts";

export default defineMain({
  stories: ["../examples/**/*.stories.tsx"],
  framework: "@storybook/react-vite",
  viteFinal: (viteConfig) => ({
    ...viteConfig,
    plugins: [sourceIds(), ...(viteConfig.plugins ?? []), tailwindcss()],
  }),
});
