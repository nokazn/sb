import type { Meta, StoryObj } from "@storybook/react-vite";

import { Button } from "./Button.tsx";

const meta = {
  title: "Examples/Button",
  component: Button,
} satisfies Meta<typeof Button>;
export default meta;

type Story = StoryObj<typeof meta>;

export const Primary: Story = {
  args: { children: "Save" },
};

export const Danger: Story = {
  args: { children: "Delete", variant: "danger" },
};
