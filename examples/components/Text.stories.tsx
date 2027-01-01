import type { Meta, StoryObj } from "@storybook/react-vite";

import { Text } from "./Text.tsx";

const meta = {
  title: "Examples/Text",
  component: Text,
} satisfies Meta<typeof Text>;
export default meta;

export const Default: StoryObj<typeof meta> = {
  args: { children: "Hello" },
};
