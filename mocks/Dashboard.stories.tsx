import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState } from "react";
import { Button } from "../src/components/Button.tsx";
import { Card } from "../src/components/Card.tsx";
import { Stack } from "../src/components/Stack.tsx";
import { Text } from "../src/components/Text.tsx";

const meta = { title: "Mocks/Dashboard" } satisfies Meta;
export default meta;

// Parts of this render are outside the editable subset: the hook call, the expression prop and the expression child stay read-only on the canvas.
export const Default: StoryObj = {
	parameters: { board: { position: { x: 480, y: 0 } } },
	render: function Render() {
		const [count, setCount] = useState(0);
		return (
			<Stack direction="horizontal" gap={16}>
				<Card title="Stats" elevated>
					<Text size="lg">Visitors</Text>
					{count > 0 && <Text>{`clicked ${count}`}</Text>}
				</Card>
				<Button label="Refresh" onClick={() => setCount(count + 1)} />
			</Stack>
		);
	},
};
