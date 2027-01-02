import preview from "../../.storybook/preview.ts";
import { Button } from "./Button.tsx";
import { Card } from "./Card.tsx";
import { Text } from "./Text.tsx";

const meta = preview.meta({
  title: "Examples/Card",
  component: Card,
});

/** Other components inside, so one screen mixes several source files. */
export const WithContent = meta.story({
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
});
