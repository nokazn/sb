import type { Meta, StoryObj } from "@storybook/react-vite";
import { Button } from "../src/components/Button.tsx";
import { Card } from "../src/components/Card.tsx";
import { Stack } from "../src/components/Stack.tsx";
import { Text } from "../src/components/Text.tsx";

const meta = {
	title: "Mocks/Settings",
	decorators: [
		(Story) => (
			<div data-meta-decorator style={{ outline: "2px dashed #a855f7" }}>
				<Story />
			</div>
		),
	],
} satisfies Meta;
export default meta;

export const Default: StoryObj = {
	parameters: { board: { position: { x: 960, y: 0 } } },
	render: () => (
		<Stack direction="vertical" gap={12}>
			<Card title="Profile">
				<Stack direction="horizontal" gap={8}>
					<Button label="Save" variant="primary" />
					<Text>Unsaved changes</Text>
					<Button label="Cancel" variant="secondary" />
				</Stack>
			</Card>
			<Button label="Sign out" variant="danger" />
		</Stack>
	),
};
