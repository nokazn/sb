import { diff } from "node:util";
import { describe, expect, it } from "vitest";
import {
	type ElementNode,
	type MockStory,
	type Node,
	type NodeId,
	temporaryNodeId,
} from "../model.ts";
import {
	componentsOf,
	insertNode,
	matchNodeIds,
	moveNode,
	removeNode,
	updateNode,
} from "../tree.ts";
import { type CsfOptions, readMock, readMockSource, writeMock } from "./csf.ts";
import { formatWithBiome } from "./format.ts";

const options: CsfOptions = {
	componentModule: (importPath) => {
		const path = /\.tsx$/.test(importPath) ? importPath : `${importPath}.tsx`;
		return path.startsWith("./src/components/") ? path : undefined;
	},
};

const projectRoot = new URL("../../..", import.meta.url).pathname;

const loginPath = "./mocks/Login.stories.tsx";
const login = `import type { Meta, StoryObj } from "@storybook/react-vite";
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
`;

const dashboardPath = "./mocks/Dashboard.stories.tsx";
const dashboard = `import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState } from "react";
import { Button } from "../src/components/Button.tsx";
import { Card } from "../src/components/Card.tsx";
import { Stack } from "../src/components/Stack.tsx";
import { Text } from "../src/components/Text.tsx";

const meta = { title: "Mocks/Dashboard" } satisfies Meta;
export default meta;

export const Default: StoryObj = {
	parameters: { board: { position: { x: 480, y: 0 } } },
	render: function Render() {
		const [count, setCount] = useState(0);
		return (
			<Stack direction="horizontal" gap={16}>
				<Card title="Stats" elevated>
					<Text size="lg">Visitors</Text>
					{count > 0 && <Text>{\`clicked \${count}\`}</Text>}
				</Card>
				<Button label="Refresh" onClick={() => setCount(count + 1)} />
			</Stack>
		);
	},
};
`;

const buttonStoriesPath = "./src/components/Button.stories.tsx";
const buttonStories = `import type { Meta, StoryObj } from "@storybook/react-vite";
import { Button } from "./Button.tsx";

const meta = {
	title: "Components/Button",
	component: Button,
	args: { label: "Button" },
} satisfies Meta<typeof Button>;
export default meta;

export const Danger: StoryObj<typeof meta> = {
	args: { label: "Delete", variant: "danger", disabled: true, onClick: () => {} },
};
`;

function readStory(source: string, path: string) {
	const { file } = readMock(source, path, options);
	const [story] = file.stories;
	if (!story) throw new Error(`${path} has no editable story`);
	return { file, story };
}

function save(
	source: string,
	path: string,
	edit: (story: MockStory) => MockStory,
) {
	const { file, story } = readStory(source, path);
	const edited = edit(story);
	const result = writeMock(source, { ...file, stories: [edited] }, options);
	if (result.kind !== "written") throw new Error("unexpected conflict");
	const reread = readStory(result.source, path).story;
	return { source: result.source, edited, reread };
}

const editRoot =
	(edit: (root: ElementNode) => ElementNode) =>
	(story: MockStory): MockStory => ({ ...story, root: edit(story.root) });

function changedLines(before: string, after: string) {
	const operations = diff(before.split("\n"), after.split("\n"));
	return {
		removed: operations.flatMap(([kind, line]) => (kind === 1 ? [line] : [])),
		added: operations.flatMap(([kind, line]) => (kind === -1 ? [line] : [])),
	};
}

const findElement = (root: Node, matches: (node: ElementNode) => boolean) => {
	const found = [...componentsOf(root)].find(matches);
	if (!found) throw new Error("no such element");
	return found;
};

const labelled = (label: string) => (node: ElementNode) =>
	[node.props.label, node.props.title].some(
		(prop) => prop?.kind === "literal" && prop.value === label,
	);

const named = (component: string) => (node: ElementNode) =>
	node.component === component;

const literal = (value: string | number | boolean) =>
	({ kind: "literal", value }) as const;

const element = (
	id: string,
	component: string,
	props: ElementNode["props"],
	children: readonly Node[] = [],
): ElementNode => ({
	kind: "element",
	id: temporaryNodeId(id),
	component,
	importPath: `./src/components/${component}.tsx`,
	props,
	children,
});

const textNode = (id: string, value: string): Node => ({
	kind: "text",
	id: temporaryNodeId(id),
	value,
});

const setProp =
	(name: string, value: string | number | boolean | undefined) =>
	(node: Node): Node => {
		if (node.kind !== "element") return node;
		const { [name]: _removed, ...rest } = node.props;
		return {
			...node,
			props: value === undefined ? rest : { ...rest, [name]: literal(value) },
		};
	};

describe("readMock and writeMock", () => {
	it.each([
		[loginPath, login],
		[dashboardPath, dashboard],
	])("writes %s back byte for byte when nothing changed", (path, source) => {
		const { file } = readMock(source, path, options);
		expect(writeMock(source, file, options)).toEqual({
			kind: "written",
			source,
		});
	});

	it("changes one line when one prop changes", () => {
		const { source } = save(
			login,
			loginPath,
			editRoot((root) =>
				updateNode(
					root,
					findElement(root, labelled("Continue")).id,
					setProp("variant", "danger"),
				),
			),
		);
		expect(changedLines(login, source)).toEqual({
			removed: ['\t\t\t\t<Button label="Continue" variant="primary" />'],
			added: ['\t\t\t\t<Button label="Continue" variant="danger" />'],
		});
	});

	it.each([
		["with the extension", login, "../src/components/Text.tsx"],
		[
			"without an extension",
			login.replaceAll('.tsx";', '";'),
			"../src/components/Text",
		],
	])(
		"adds the import of a component placed for the first time %s, like the file's relative imports",
		async (_style, source, specifier) => {
			const welcome = element("welcome", "Text", { size: literal("sm") }, [
				textNode("welcome-text", "Welcome back"),
			]);
			const {
				source: written,
				edited,
				reread,
			} = save(
				source,
				loginPath,
				editRoot((root) =>
					insertNode(root, findElement(root, named("Card")).id, 0, welcome),
				),
			);
			const formatted = await formatWithBiome(written, loginPath, projectRoot);
			expect(changedLines(source, formatted)).toEqual({
				removed: [],
				added: [
					`import { Text } from "${specifier}";`,
					'\t\t\t\t<Text size="sm">Welcome back</Text>',
				],
			});
			expect(matchNodeIds(edited.root, reread.root)).toBeDefined();
		},
	);

	it("removes the import of a component that no code uses any more, and only that one", () => {
		const { source } = save(
			login,
			loginPath,
			editRoot((root) => {
				const card = findElement(root, named("Card"));
				return removeNode(
					removeNode(root, findElement(card, labelled("Continue")).id),
					findElement(card, labelled("Forgot password")).id,
				);
			}),
		);
		expect(changedLines(login, source)).toEqual({
			removed: [
				'import { Button } from "../src/components/Button.tsx";',
				'\t\t\t<Card title="Sign in">',
				'\t\t\t\t<Button label="Continue" variant="primary" />',
				'\t\t\t\t<Button label="Forgot password" variant="secondary" />',
				"\t\t\t</Card>",
			],
			added: ['\t\t\t<Card title="Sign in" />'],
		});
	});

	it("keeps the import of a component that read-only code still uses", () => {
		const { source } = save(
			dashboard,
			dashboardPath,
			editRoot((root) => removeNode(root, findElement(root, named("Text")).id)),
		);
		expect(changedLines(dashboard, source)).toEqual({
			removed: ['\t\t\t\t\t<Text size="lg">Visitors</Text>'],
			added: [],
		});
	});

	it("moves a node to another parent while editing its props", () => {
		const { source, edited, reread } = save(
			login,
			loginPath,
			editRoot((root) => {
				const forgot = findElement(root, labelled("Forgot password"));
				const moved = moveNode(root, forgot.id, root.id, root.children.length);
				return updateNode(
					updateNode(moved, forgot.id, setProp("variant", undefined)),
					forgot.id,
					setProp("disabled", true),
				);
			}),
		);
		expect(changedLines(login, source)).toEqual({
			removed: [
				'\t\t\t\t<Button label="Forgot password" variant="secondary" />',
			],
			added: ['\t\t\t<Button label="Forgot password" disabled />'],
		});
		expect(matchNodeIds(edited.root, reread.root)).toBeDefined();
	});

	it("reads and writes the board position in parameters.board.position", async () => {
		expect(readStory(dashboard, dashboardPath).story.board).toEqual({
			position: { x: 480, y: 0 },
		});
		const { source, reread } = save(login, loginPath, (story) => ({
			...story,
			board: { position: { x: 120, y: -40 } },
		}));
		expect(reread.board).toEqual({ position: { x: 120, y: -40 } });
		const formatted = await formatWithBiome(source, loginPath, projectRoot);
		expect(changedLines(login, formatted)).toEqual({
			removed: ["\tparameters: { board: { position: { x: 0, y: 0 } } },"],
			added: ["\tparameters: { board: { position: { x: 120, y: -40 } } },"],
		});
	});

	it("reads a story without a board position at the origin and does not add one on save", () => {
		const unplaced = login.replace(
			"\tparameters: { board: { position: { x: 0, y: 0 } } },\n",
			"",
		);
		const { file, story } = readStory(unplaced, loginPath);
		expect(story.board).toEqual({ position: { x: 0, y: 0 } });
		expect(writeMock(unplaced, file, options)).toEqual({
			kind: "written",
			source: unplaced,
		});
	});

	it("writes a board position, a JSX edit and an import in one save", () => {
		const { reread } = save(login, loginPath, (story) => ({
			...story,
			board: { position: { x: 8, y: 16 } },
			root: insertNode(
				story.root,
				story.root.id,
				0,
				element("title", "Text", {}, [textNode("title-text", "Hello")]),
			),
		}));
		expect(reread.board.position).toEqual({ x: 8, y: 16 });
		expect(reread.root.children[0]).toMatchObject({
			component: "Text",
			children: [{ kind: "text", value: "Hello" }],
		});
	});

	it("keeps the hook call, the expression prop and the expression child while editing text and props", () => {
		const { source, reread } = save(
			dashboard,
			dashboardPath,
			editRoot((root) => {
				const card = findElement(root, named("Card"));
				const text = findElement(root, named("Text")).children[0];
				if (text?.kind !== "text") throw new Error("Text has no text child");
				return updateNode(
					updateNode(root, card.id, setProp("title", "Traffic")),
					text.id,
					() => ({ ...text, value: "Unique visitors" }),
				);
			}),
		);
		expect(changedLines(dashboard, source)).toEqual({
			removed: [
				'\t\t\t\t<Card title="Stats" elevated>',
				'\t\t\t\t\t<Text size="lg">Visitors</Text>',
			],
			added: [
				'\t\t\t\t<Card title="Traffic" elevated>',
				'\t\t\t\t\t<Text size="lg">Unique visitors</Text>',
			],
		});
		expect(reread.readonlyStatements).toEqual([
			"const [count, setCount] = useState(0);",
		]);
	});

	it("keeps opaque code as written when it moves into a new element", () => {
		const { source, edited, reread } = save(
			dashboard,
			dashboardPath,
			editRoot((root) => {
				const card = findElement(root, named("Card"));
				const expressionChild = card.children[1];
				const refresh = findElement(root, labelled("Refresh"));
				if (expressionChild?.kind !== "opaque")
					throw new Error("no opaque child");
				const actions = element("actions", "Card", {
					title: literal("Actions"),
				});
				const withActions = insertNode(
					removeNode(removeNode(root, expressionChild.id), refresh.id),
					root.id,
					root.children.length,
					actions,
				);
				return insertNode(
					insertNode(withActions, actions.id, 0, refresh),
					actions.id,
					1,
					expressionChild,
				);
			}),
		);
		expect(source).toContain(
			[
				'\t\t\t\t<Card title="Actions">',
				'\t\t\t\t\t<Button label="Refresh" onClick={() => setCount(count + 1)} />',
				`\t\t\t\t\t{count > 0 && <Text>{\`clicked \${count}\`}</Text>}`,
				"\t\t\t\t</Card>",
			].join("\n"),
		);
		expect(matchNodeIds(edited.root, reread.root)).toBeDefined();
	});

	it("places an args-only story as one element", () => {
		const copied = readMockSource(
			buttonStories,
			buttonStoriesPath,
			"Danger",
			options,
		);
		if (copied.kind !== "supported") throw new Error(copied.reason);
		const { id: _id, ...template } = copied.root;
		expect(template).toEqual({
			kind: "element",
			component: "Button",
			importPath: "./src/components/Button.tsx",
			props: {
				label: literal("Delete"),
				variant: literal("danger"),
				disabled: literal(true),
			},
			children: [],
		});
		const { source } = save(
			login,
			loginPath,
			editRoot((root) => {
				const card = findElement(root, named("Card"));
				return insertNode(root, card.id, card.children.length, copied.root);
			}),
		);
		expect(changedLines(login, source).added).toEqual([
			'\t\t\t\t<Button label="Delete" variant="danger" disabled />',
		]);
	});

	it("refuses to write when the file changed since it was read", () => {
		const { file } = readMock(login, loginPath, options);
		expect(writeMock(`${login}\n`, file, options)).toEqual({
			kind: "conflict",
		});
	});

	it("gives children to a self-closing element while adding a prop to it", () => {
		const withEmptyCard = login.replace(
			'<Button label="Forgot password" variant="secondary" />',
			'<Card title="Help" />',
		);
		const { source, edited, reread } = save(
			withEmptyCard,
			loginPath,
			editRoot((root) => {
				const help = findElement(root, labelled("Help"));
				return insertNode(
					updateNode(root, help.id, setProp("elevated", true)),
					help.id,
					0,
					textNode("help-text", "a < b "),
				);
			}),
		);
		expect(changedLines(withEmptyCard, source).added).toEqual([
			'\t\t\t\t<Card title="Help" elevated>{"a < b "}</Card>',
		]);
		expect(matchNodeIds(edited.root, reread.root)).toBeDefined();
	});

	it("reports the stories it cannot open, why, and where they sit on the board", () => {
		const source = `${login}
export const ArgsOnly: StoryObj = {
	parameters: { board: { position: { x: 480, y: 40 } } },
	args: { label: "x" },
};

export const Fragment: StoryObj = { render: () => <></> };
`;
		const { file, unsupported } = readMock(source, loginPath, options);
		expect(file.stories.map((story) => story.exportName)).toEqual(["Default"]);
		expect(unsupported).toEqual([
			{
				exportName: "ArgsOnly",
				reason: "the story has no inline render function",
				board: { position: { x: 480, y: 40 } },
			},
			{
				exportName: "Fragment",
				reason: "render does not return a JSX element",
				board: { position: { x: 0, y: 0 } },
			},
		]);
	});

	it("reads ids that stay unique across the file", () => {
		const { story } = readStory(dashboard, dashboardPath);
		const ids: NodeId[] = [];
		const collect = (node: Node) => {
			ids.push(node.id);
			if (node.kind === "element") node.children.forEach(collect);
		};
		collect(story.root);
		expect(new Set(ids).size).toBe(ids.length);
	});
});
