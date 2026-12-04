import type { Meta, StoryObj } from "@storybook/react-vite";
import { Text } from "./Text.tsx";

const meta = {
	title: "Components/Text",
	component: Text,
} satisfies Meta<typeof Text>;
export default meta;

export const Large: StoryObj<typeof meta> = {
	args: { children: "Hello", size: "lg" },
};
