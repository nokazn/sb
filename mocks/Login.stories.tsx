import type { Meta, StoryObj } from "@storybook/react-vite";
import { Button } from "../src/components/Button.tsx";
import { Card } from "../src/components/Card.tsx";
import { Stack } from "../src/components/Stack.tsx";

const meta = { title: "Mocks/Login" } satisfies Meta;
export default meta;

export const Default: StoryObj = {
	parameters: { board: { position: { x: 0, y: 0 } } },
	render: () => (
		<Stack direction="vertical" gap={12}>
			<Card title="Sign in">
				<Button label="Continue" variant="primary" />
				<Button label="Forgot password" variant="secondary" />
			</Card>
		</Stack>
	),
};
