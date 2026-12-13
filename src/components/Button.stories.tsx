import type { Meta, StoryObj } from "@storybook/react-vite";
import { Button } from "./Button.tsx";

const meta = {
	title: "Components/Button",
	component: Button,
	args: { label: "Button" },
} satisfies Meta<typeof Button>;
export default meta;

type Story = StoryObj<typeof meta>;

export const Primary: Story = { args: { label: "Save", variant: "primary" } };

export const Danger: Story = {
	args: { label: "Delete", variant: "danger", disabled: true },
};
