import preview from "../../.storybook/preview.ts";
import { Button } from "./Button.tsx";

const meta = preview.meta({
  title: "Examples/Button",
  component: Button,
});

export const Primary = meta.story({
  args: { children: "Save" },
});

export const Danger = meta.story({
  args: { children: "Delete", variant: "danger" },
});
