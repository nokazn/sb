import type { Meta, StoryObj } from "@storybook/react-vite";
import { type EditorParameter, editorParameter } from "../canvas-protocol.ts";
import { Board } from "./board.tsx";

const editor: EditorParameter = { disable: true };

const meta = {
	title: "Mocks Board",
	parameters: {
		layout: "fullscreen",
		controls: { disable: true },
		[editorParameter]: editor,
	},
} satisfies Meta;
export default meta;

export const MocksBoard: StoryObj = {
	render: (_args, { globals }) => <Board globals={globals} />,
};
