import type { Decorator } from "@storybook/react-vite";
import { editGlobal } from "../canvas-protocol.ts";
import { MockCanvas } from "./canvas.tsx";

/**
 * While a story is open in the editor, render the editor's tree instead of the story's own render.
 * Replacing `originalStoryFn` through the context update swaps only that innermost render, so the
 * story's, the meta's and the project's decorators still wrap the canvas.
 */
const withMockEditor: Decorator = (Story, context) =>
	context.globals[editGlobal] === true
		? Story({
				originalStoryFn: () => <MockCanvas storyId={context.id} />,
			} as Parameters<typeof Story>[0])
		: Story();

export const decorators = [withMockEditor];

export const initialGlobals = { [editGlobal]: false };
