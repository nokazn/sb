import type { Meta, StoryObj } from "@storybook/react-vite";
import { Stack } from "./Stack.tsx";

const meta = {
	title: "Components/Stack",
	component: Stack,
} satisfies Meta<typeof Stack>;
export default meta;

export const Horizontal: StoryObj<typeof meta> = {
	args: { direction: "horizontal", gap: 16 },
};
