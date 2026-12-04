import {
	mkdir,
	mkdtemp,
	readFile,
	realpath,
	symlink,
	writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import type { MockFile } from "../model.ts";
import { type Channel, call } from "../protocol.ts";
import { insertNode } from "../tree.ts";
import { formatWithBiome } from "./format.ts";
import { createHandlers, serveChannel } from "./handler.ts";

const login = `import type { Meta, StoryObj } from "@storybook/react-vite";
import { Button } from "../src/components/Button.tsx";
import { Stack } from "../src/components/Stack.tsx";

const meta = { title: "Mocks/Login" } satisfies Meta;
export default meta;

export const Default: StoryObj = {
	render: () => (
		<Stack direction="vertical" gap={12}>
			<Button label="Continue" variant="primary" />
		</Stack>
	),
};
`;

const buttonStories = `import type { Meta, StoryObj } from "@storybook/react-vite";
import { Button } from "./Button.tsx";

const meta = { title: "Components/Button", component: Button } satisfies Meta<typeof Button>;
export default meta;

export const Primary: StoryObj<typeof meta> = {
	render: () => <Button label="Save" />,
};
`;

function createChannel(): Channel {
	const listeners = new Map<string, Set<(payload: unknown) => void>>();
	return {
		on: (event, listener) => {
			listeners.set(
				event,
				(listeners.get(event) ?? new Set()).add(
					listener as (payload: unknown) => void,
				),
			);
		},
		off: (event, listener) => {
			listeners.get(event)?.delete(listener as (payload: unknown) => void);
		},
		emit: (event, payload) => {
			for (const listener of [...(listeners.get(event) ?? [])])
				listener(payload);
		},
	};
}

let projectRoot: string;
let channel: Channel;

beforeEach(async () => {
	projectRoot = await realpath(await mkdtemp(join(tmpdir(), "mock-editor-")));
	await mkdir(join(projectRoot, "mocks"));
	await mkdir(join(projectRoot, "src/components"), { recursive: true });
	await mkdir(join(projectRoot, "outside"));
	await writeFile(join(projectRoot, "mocks/Login.stories.tsx"), login);
	await writeFile(
		join(projectRoot, "src/components/Button.stories.tsx"),
		buttonStories,
	);
	await writeFile(join(projectRoot, "outside/Escape.stories.tsx"), login);
	await symlink(
		join(projectRoot, "outside/Escape.stories.tsx"),
		join(projectRoot, "mocks/Escape.stories.tsx"),
	);
	const docgen = await readFile(
		new URL("./fixtures/docgen.json", import.meta.url),
		"utf8",
	);
	channel = createChannel();
	serveChannel(
		channel,
		createHandlers({
			projectRoot,
			writableDirectories: ["mocks"],
			isComponentModule: (importPath) =>
				importPath.startsWith("./src/components/") &&
				!importPath.includes(".stories."),
			loadDocgen: async () =>
				JSON.parse(docgen.replaceAll("<root>", projectRoot)),
			format: (source, path) => formatWithBiome(source, path, projectRoot),
		}),
	);
});

const readDisk = (path: string) => readFile(join(projectRoot, path), "utf8");

describe("the mock editor channel", () => {
	it("answers the catalog with enum values and ReactNode slots", async () => {
		const catalog = await call(channel, "catalog", {});
		expect(catalog.writableDirectories).toEqual(["mocks"]);
		expect(catalog.components.map((component) => component.name)).toEqual([
			"Button",
			"Card",
			"Stack",
			"Text",
		]);
		const props = Object.fromEntries(
			catalog.components.map((component) => [
				component.name,
				Object.fromEntries(component.props.map((prop) => [prop.name, prop])),
			]),
		);
		expect(props.Button?.variant?.type).toEqual({
			kind: "enum",
			values: expect.arrayContaining(["primary", "secondary", "danger"]),
		});
		expect(props.Stack?.children?.type).toEqual({ kind: "node" });
		expect(props.Card?.children?.type).toEqual({ kind: "node" });
		expect(props.Text?.children).toEqual({
			name: "children",
			required: true,
			type: { kind: "string" },
		});
		expect(catalog.components[0]?.importPath).toBe(
			"./src/components/Button.tsx",
		);
	});

	it("saves an edit to a mock as formatted code and answers the file as saved", async () => {
		const { file } = await call(channel, "readMock", {
			path: "./mocks/Login.stories.tsx",
		});
		const [story] = file.stories;
		if (!story) throw new Error("Login has no story");
		const result = await call(channel, "writeMock", {
			file: {
				...file,
				stories: [
					{
						...story,
						root: insertNode(story.root, story.root.id, 1, {
							kind: "element",
							id: "new:card" as never,
							component: "Card",
							importPath: "./src/components/Card.tsx",
							props: { title: { kind: "literal", value: "Help" } },
							children: [],
						}),
					},
				],
			},
		});
		const saved = await readDisk("mocks/Login.stories.tsx");
		expect(saved).toContain(
			'import { Card } from "../src/components/Card.tsx";',
		);
		expect(saved).toContain('\t\t\t<Card title="Help" />');
		expect(result.kind).toBe("saved");
		const reread = await call(channel, "readMock", {
			path: "./mocks/Login.stories.tsx",
		});
		expect(result).toEqual({ kind: "saved", file: reread.file });
	});

	it("reads imports without an extension and adds new ones without one", async () => {
		for (const component of ["Button", "Card", "Stack"])
			await writeFile(
				join(projectRoot, `src/components/${component}.tsx`),
				`export const ${component} = () => null;\n`,
			);
		await writeFile(
			join(projectRoot, "mocks/Login.stories.tsx"),
			login.replaceAll('.tsx";', '";'),
		);
		const { file } = await call(channel, "readMock", {
			path: "./mocks/Login.stories.tsx",
		});
		const [story] = file.stories;
		if (!story) throw new Error("Login has no story");
		expect(story.root).toMatchObject({
			component: "Stack",
			importPath: "./src/components/Stack.tsx",
		});
		const result = await call(channel, "writeMock", {
			file: {
				...file,
				stories: [
					{
						...story,
						root: insertNode(story.root, story.root.id, 1, {
							kind: "element",
							id: "new:card" as never,
							component: "Card",
							importPath: "./src/components/Card.tsx",
							props: {},
							children: [],
						}),
					},
				],
			},
		});
		expect(result.kind).toBe("saved");
		expect(await readDisk("mocks/Login.stories.tsx")).toContain(
			'import { Card } from "../src/components/Card";',
		);
	});

	it.each([
		"./src/components/Button.stories.tsx",
		"./mocks/../src/components/Button.stories.tsx",
		"./mocks/Escape.stories.tsx",
		"./mocks/Missing.ts",
	])("refuses to read or write %s", async (path) => {
		const { file } = await call(channel, "readMock", {
			path: "./mocks/Login.stories.tsx",
		});
		await expect(call(channel, "readMock", { path })).rejects.toThrow(
			"is not a story file in mocks",
		);
		await expect(
			call(channel, "writeMock", { file: { ...file, path } }),
		).rejects.toThrow("is not a story file in mocks");
		expect(await readDisk("src/components/Button.stories.tsx")).toBe(
			buttonStories,
		);
		expect(await readDisk("outside/Escape.stories.tsx")).toBe(login);
	});

	it("answers a conflict and keeps the file when it changed after it was read", async () => {
		const { file } = await call(channel, "readMock", {
			path: "./mocks/Login.stories.tsx",
		});
		const changedOnDisk = login.replace("Continue", "Next");
		await writeFile(
			join(projectRoot, "mocks/Login.stories.tsx"),
			changedOnDisk,
		);
		await expect(call(channel, "writeMock", { file })).resolves.toEqual({
			kind: "conflict",
		});
		expect(await readDisk("mocks/Login.stories.tsx")).toBe(changedOnDisk);
	});

	it("refuses a tree whose names would write code into the file", async () => {
		const { file } = await call(channel, "readMock", {
			path: "./mocks/Login.stories.tsx",
		});
		const [story] = file.stories;
		if (!story) throw new Error("Login has no story");
		const injected: MockFile = {
			...file,
			stories: [
				{
					...story,
					root: { ...story.root, component: "Stack onClick={alert(1)}" },
				},
			],
		};
		await expect(
			call(channel, "writeMock", { file: injected }),
		).rejects.toThrow("is not allowed");
		expect(await readDisk("mocks/Login.stories.tsx")).toBe(login);
	});
});
