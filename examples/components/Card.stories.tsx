import type { Meta, StoryObj } from "@storybook/react-vite";

import { Button } from "./Button.tsx";
import { Card } from "./Card.tsx";
import { Text } from "./Text.tsx";

const meta = {
  title: "Examples/Card",
  component: Card,
} satisfies Meta<typeof Card>;
export default meta;

/** Other components inside, so one screen mixes several source files. */
export const WithContent: StoryObj<typeof meta> = {
  args: {
    title: "Plan",
    elevated: true,
    children: (
      <>
        <Text>Renews every month.</Text>
        <Button>Change plan</Button>
      </>
    ),
  },
};
