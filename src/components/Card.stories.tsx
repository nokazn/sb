import type { Meta, StoryObj } from "@storybook/react-vite";
import { Card } from "./Card.tsx";

const meta = {
	title: "Components/Card",
	component: Card,
} satisfies Meta<typeof Card>;
export default meta;

export const Elevated: StoryObj<typeof meta> = {
	args: { title: "Card title", elevated: true },
};
