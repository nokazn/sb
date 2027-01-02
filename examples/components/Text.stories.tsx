import preview from "../../.storybook/preview.ts";
import { Text } from "./Text.tsx";

const meta = preview.meta({
  title: "Examples/Text",
  component: Text,
});

export const Default = meta.story({
  args: { children: "Hello" },
});
