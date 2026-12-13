import { existsSync } from "node:fs";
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
import { fileURLToPath } from "node:url";
import { beforeEach, describe, expect, it } from "vitest";
import { moveFrame } from "../board.ts";
import { createController } from "../manager/controller.ts";
import type { MockFile } from "../model.ts";
import {
	type Channel,
	call,
	type RequestMessage,
	type ResponseMessage,
	requestEvent,
	responseEvent,
} from "../protocol.ts";
import { insertNode } from "../tree.ts";
import { formatWithBiome } from "./format.ts";
import { createHandlers, serveChannel } from "./handler.ts";
import { projectTailwind, type Tailwind } from "./tailwind.ts";

const sbTailwind = projectTailwind(
	fileURLToPath(new URL("../../..", import.meta.url)),
	"src/styles.css",
);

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
import { useState } from "react";
import { Button } from "./Button.tsx";

const meta = { title: "Components/Button", component: Button } satisfies Meta<typeof Button>;
export default meta;

export const Primary: StoryObj<typeof meta> = {
	render: () => <Button label="Save" />,
};

export const Danger: StoryObj<typeof meta> = {
	args: { label: "Delete", variant: "danger", disabled: true, onClick: () => {} },
};

export const Counting: StoryObj<typeof meta> = {
	render: function Render() {
		const [count] = useState(0);
		return <Button label={String(count)} />;
	},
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
	for (const component of ["Button", "Card", "Stack", "Text"])
		await writeFile(
			join(projectRoot, `src/components/${component}.tsx`),
			`export const ${component} = () => null;\n`,
		);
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
	channel = await serve(sbTailwind);
});

/** A channel the preset serves for the project under test, with `tailwind` as its Tailwind. */
async function serve(tailwind: Tailwind | undefined): Promise<Channel> {
	const docgen = await readFile(
		new URL("./fixtures/docgen.json", import.meta.url),
		"utf8",
	);
	const served = createChannel();
	serveChannel(
		served,
		createHandlers({
			projectRoot,
			writableDirectories: ["mocks"],
			isComponentModule: (importPath) =>
				importPath.startsWith("./src/components/") &&
				!importPath.includes(".stories."),
			loadDocgen: async () =>
				JSON.parse(docgen.replaceAll("<root>", projectRoot)),
			format: (source, path) => formatWithBiome(source, path, projectRoot),
			storyTypesModule: "@storybook/react-vite",
			tailwind,
		}),
	);
	return served;
}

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
		expect(result).toEqual({ kind: "saved", ...reread });
	});

	it("reads imports without an extension and adds new ones without one", async () => {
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

const settings = `import type { Meta, StoryObj } from "@storybook/react-vite";
import { Stack } from "../src/components/Stack.tsx";

const meta = { title: "Mocks/Settings" } satisfies Meta;
export default meta;

export const Default: StoryObj = {
	parameters: { board: { position: { x: 500, y: 60 } } },
	render: () => <Stack direction="vertical" />,
};

export const Notes: StoryObj = {
	parameters: { board: { position: { x: 1000, y: 400 } } },
	args: {},
};
`;

describe("moving a story on the board", () => {
	beforeEach(async () => {
		await writeFile(join(projectRoot, "mocks/Settings.stories.tsx"), settings);
	});

	it("writes the position of a story, editable or not, and answers the file as written", async () => {
		const { file } = await call(channel, "readMock", {
			path: "./mocks/Settings.stories.tsx",
		});
		const result = await call(channel, "moveStory", {
			path: file.path,
			exportName: "Notes",
			position: { x: 1200, y: 480 },
			hash: file.hash,
		});
		const saved = await readDisk("mocks/Settings.stories.tsx");
		expect(saved).toBe(
			settings.replace("{ x: 1000, y: 400 }", "{ x: 1200, y: 480 }"),
		);
		expect(result).toEqual({
			kind: "saved",
			...(await call(channel, "readMock", { path: file.path })),
		});
		if (result.kind !== "saved") throw new Error("the move conflicted");
		expect(result.unsupported).toMatchObject([
			{ exportName: "Notes", board: { position: { x: 1200, y: 480 } } },
		]);
	});

	it("answers a conflict and writes nothing when the hash is stale", async () => {
		const { file } = await call(channel, "readMock", {
			path: "./mocks/Settings.stories.tsx",
		});
		const changedOnDisk = settings.replace("vertical", "horizontal");
		await writeFile(
			join(projectRoot, "mocks/Settings.stories.tsx"),
			changedOnDisk,
		);
		await expect(
			call(channel, "moveStory", {
				path: file.path,
				exportName: "Default",
				position: { x: 0, y: 0 },
				hash: file.hash,
			}),
		).resolves.toEqual({ kind: "conflict" });
		expect(await readDisk("mocks/Settings.stories.tsx")).toBe(changedOnDisk);
	});

	it("reads the file again and moves the story once more when the board's hash is stale", async () => {
		const { file } = await call(channel, "readMock", {
			path: "./mocks/Settings.stories.tsx",
		});
		await writeFile(
			join(projectRoot, "mocks/Settings.stories.tsx"),
			settings.replace("vertical", "horizontal"),
		);
		const result = await moveFrame(channel, {
			path: file.path,
			exportName: "Default",
			position: { x: 40, y: 80 },
			hash: file.hash,
		});
		expect(result.kind).toBe("saved");
		expect(await readDisk("mocks/Settings.stories.tsx")).toBe(
			settings
				.replace("vertical", "horizontal")
				.replace("{ x: 500, y: 60 }", "{ x: 40, y: 80 }"),
		);
	});

	it("tries only once more after a conflict", async () => {
		const requests: RequestMessage[] = [];
		const answers: Record<string, unknown> = {
			moveStory: { kind: "conflict" },
			readMock: {
				file: {
					path: "./mocks/Settings.stories.tsx",
					hash: "current",
					stories: [],
				},
				unsupported: [],
			},
		};
		const server = createChannel();
		server.on(requestEvent, (request: RequestMessage) => {
			requests.push(request);
			const response: ResponseMessage = {
				id: request.id,
				ok: true,
				result: JSON.stringify(answers[request.method]),
			};
			server.emit(responseEvent, response);
		});
		const result = await moveFrame(server, {
			path: "./mocks/Settings.stories.tsx",
			exportName: "Default",
			position: { x: 40, y: 80 },
			hash: "stale",
		});
		expect(result).toEqual({ kind: "conflict" });
		expect(
			requests.map(({ method, params }) => [method, JSON.parse(params).hash]),
		).toEqual([
			["moveStory", "stale"],
			["readMock", undefined],
			["moveStory", "current"],
		]);
	});
});

describe("creating a mock", () => {
	beforeEach(async () => {
		await writeFile(join(projectRoot, "mocks/Settings.stories.tsx"), settings);
	});

	const created = (name: string, imports: string, render: string) =>
		[
			'import type { Meta, StoryObj } from "@storybook/react-vite";',
			imports,
			"",
			`const meta = { title: "Mocks/${name}" } satisfies Meta;`,
			"export default meta;",
			"",
			"export const Default: StoryObj = {",
			"\tparameters: { board: { position: { x: 1480, y: 400 } } },",
			`\trender: () => ${render},`,
			"};",
			"",
		].join("\n");

	it("starts a blank mock from a container with its required props, right of the rightmost frame", async () => {
		const result = await call(channel, "createMock", {
			name: "Profile",
			source: { kind: "blank", component: "Card" },
		});
		expect(result).toEqual({
			path: "./mocks/Profile.stories.tsx",
			exportName: "Default",
		});
		expect(await readDisk("mocks/Profile.stories.tsx")).toBe(
			created(
				"Profile",
				'import { Card } from "../src/components/Card";',
				'<Card title="Card" />',
			),
		);
		const { file } = await call(channel, "readMock", { path: result.path });
		expect(file.stories[0]?.root).toMatchObject({ component: "Card" });
	});

	const danger = {
		kind: "story",
		path: "./src/components/Button.stories.tsx",
		exportName: "Danger",
	} as const;

	it("wraps the one element of an args-only story, with its literal args, in the picked container", async () => {
		await expect(
			call(channel, "checkMockSource", { source: danger }),
		).resolves.toEqual({ kind: "supported", containerRequired: true });
		await call(channel, "createMock", {
			name: "DeleteButton",
			source: { ...danger, container: "Stack" },
		});
		expect(await readDisk("mocks/DeleteButton.stories.tsx")).toBe(
			created(
				"DeleteButton",
				[
					'import { Button } from "../src/components/Button";',
					'import { Stack } from "../src/components/Stack";',
				].join("\n"),
				[
					"(",
					"\t\t<Stack>",
					'\t\t\t<Button label="Delete" variant="danger" disabled />',
					"\t\t</Stack>",
					"\t)",
				].join("\n"),
			),
		);
		expect(await readDisk("src/components/Button.stories.tsx")).toBe(
			buttonStories,
		);
	});

	it("refuses to copy a story whose root is no container without a container, and creates nothing", async () => {
		await expect(
			call(channel, "createMock", { name: "DeleteButton", source: danger }),
		).rejects.toThrow(
			"Button does not take elements as children, so the copy needs a container",
		);
		expect(
			existsSync(join(projectRoot, "mocks/DeleteButton.stories.tsx")),
		).toBe(false);
	});

	it.each([
		["Button", "Button is not a container in the catalog"],
		["Missing", "Missing is not a container in the catalog"],
		["Stack Card", "params.source.container is not allowed: Stack Card"],
	])(
		"refuses %s as the container, and creates nothing",
		async (container, reason) => {
			await expect(
				call(channel, "createMock", {
					name: "DeleteButton",
					source: { ...danger, container },
				}),
			).rejects.toThrow(reason);
			expect(
				existsSync(join(projectRoot, "mocks/DeleteButton.stories.tsx")),
			).toBe(false);
		},
	);

	it("copies the render of a story whose root is a container, as the root and without a wrapper", async () => {
		const source = {
			kind: "story",
			path: "./mocks/Login.stories.tsx",
			exportName: "Default",
		} as const;
		await expect(call(channel, "checkMockSource", { source })).resolves.toEqual(
			{ kind: "supported", containerRequired: false },
		);
		await expect(
			call(channel, "createMock", {
				name: "LoginCopy",
				source: { ...source, container: "Card" },
			}),
		).rejects.toThrow(
			"Stack already takes elements as children, so the copy takes no container",
		);
		await call(channel, "createMock", { name: "LoginCopy", source });
		expect(await readDisk("mocks/LoginCopy.stories.tsx")).toBe(
			created(
				"LoginCopy",
				[
					'import { Button } from "../src/components/Button";',
					'import { Stack } from "../src/components/Stack";',
				].join("\n"),
				[
					"(",
					'\t\t<Stack direction="vertical" gap={12}>',
					'\t\t\t<Button label="Continue" variant="primary" />',
					"\t\t</Stack>",
					"\t)",
				].join("\n"),
			),
		);
		expect(await readDisk("mocks/Login.stories.tsx")).toBe(login);
	});

	it("tells why a story cannot be copied, and creates nothing from it", async () => {
		const source = {
			kind: "story",
			path: "./src/components/Button.stories.tsx",
			exportName: "Counting",
		} as const;
		const reason =
			"render runs code before it returns the JSX, such as hook calls";
		await expect(call(channel, "checkMockSource", { source })).resolves.toEqual(
			{ kind: "unsupported", reason },
		);
		await expect(
			call(channel, "checkMockSource", {
				source: { ...source, exportName: "Danger" },
			}),
		).resolves.toEqual({ kind: "supported", containerRequired: true });
		await expect(
			call(channel, "createMock", { name: "Counter", source }),
		).rejects.toThrow(reason);
		await expect(
			call(channel, "createMock", {
				name: "Counter",
				source: { kind: "blank", component: "Button" },
			}),
		).rejects.toThrow("Button does not take elements as children");
		expect(existsSync(join(projectRoot, "mocks/Counter.stories.tsx"))).toBe(
			false,
		);
	});

	it.each(["profile", "Pro-file", "../Profile", "Profile.stories"])(
		"refuses the name %s",
		async (name) => {
			await expect(
				call(channel, "createMock", {
					name,
					source: { kind: "blank", component: "Stack" },
				}),
			).rejects.toThrow("params.name is not allowed");
		},
	);

	it("refuses to overwrite an existing file", async () => {
		await expect(
			call(channel, "createMock", {
				name: "Login",
				source: { kind: "blank", component: "Stack" },
			}),
		).rejects.toThrow("./mocks/Login.stories.tsx already exists");
		expect(await readDisk("mocks/Login.stories.tsx")).toBe(login);
	});

	it("refuses to read a source outside the project or that is not a story file", async () => {
		const elsewhere = await realpath(
			await mkdtemp(join(tmpdir(), "mock-editor-elsewhere-")),
		);
		await writeFile(join(elsewhere, "Secret.stories.tsx"), login);
		await symlink(
			join(elsewhere, "Secret.stories.tsx"),
			join(projectRoot, "src/components/Secret.stories.tsx"),
		);
		for (const path of [
			"./src/components/Secret.stories.tsx",
			"./../Secret.stories.tsx",
			"./src/components/Button.tsx",
		])
			await expect(
				call(channel, "createMock", {
					name: "Stolen",
					source: { kind: "story", path, exportName: "Default" },
				}),
			).rejects.toThrow(`${path} is not a story file in the project`);
		expect(existsSync(join(projectRoot, "mocks/Stolen.stories.tsx"))).toBe(
			false,
		);
	});
});

describe("saving from the editor", () => {
	const loginStory = {
		storyId: "mocks-login--default",
		importPath: "./mocks/Login.stories.tsx",
		exportName: "Default",
	};

	async function editContinueLabel() {
		const controller = createController(channel);
		await controller.open(loginStory);
		const { editor } = controller.getState();
		if (editor.phase !== "editing")
			throw new Error(`editor is ${editor.phase}`);
		const [button] = editor.session.root.children;
		if (!button) throw new Error("Login has no button");
		controller.dispatch({
			type: "setProp",
			id: button.id,
			name: "label",
			value: "Next",
			typing: false,
		});
		return controller;
	}

	const statusOf = (controller: ReturnType<typeof createController>) => {
		const { editor } = controller.getState();
		return editor.phase === "editing" ? editor.session.status : editor.phase;
	};

	it("saves on top of a board move made after the mock was opened", async () => {
		const controller = await editContinueLabel();
		const { file } = await call(channel, "readMock", {
			path: loginStory.importPath,
		});
		await call(channel, "moveStory", {
			path: file.path,
			exportName: "Default",
			position: { x: 300, y: 20 },
			hash: file.hash,
		});
		await controller.save();
		expect(statusOf(controller)).toEqual({ kind: "idle" });
		expect(await readDisk("mocks/Login.stories.tsx")).toBe(
			login
				.replace("Continue", "Next")
				.replace(
					"\t),\n};",
					"\t),\n\tparameters: { board: { position: { x: 300, y: 20 } } },\n};",
				),
		);
	});

	it("reports a conflict and writes nothing when the edited story changed on disk", async () => {
		const controller = await editContinueLabel();
		const changedOnDisk = login.replace("Continue", "Proceed");
		await writeFile(
			join(projectRoot, "mocks/Login.stories.tsx"),
			changedOnDisk,
		);
		await controller.save();
		expect(statusOf(controller)).toEqual({ kind: "conflict" });
		expect(await readDisk("mocks/Login.stories.tsx")).toBe(changedOnDisk);
	});
});

describe("Tailwind over the channel", () => {
	it("answers the catalog with the theme's tokens and compiles classes to CSS", async () => {
		const catalog = await call(channel, "catalog", {});
		expect(
			catalog.theme.kind === "loaded" && catalog.theme.tokens.color,
		).toContainEqual({
			name: "accent",
			value: "#f59e0b",
		});
		const { css } = await call(channel, "classCss", {
			classes: ["bg-accent", "md:p-6"],
		});
		expect(css).toContain(".bg-accent");
		expect(css).toContain(".md\\:p-6");
	});

	it("refuses a class with whitespace in it", async () => {
		await expect(
			call(channel, "classCss", { classes: ["bg-accent p-6"] }),
		).rejects.toThrow("params.classes[0] is not allowed");
	});

	it("still answers the components when the theme fails to load, with the reason", async () => {
		const brokenTheme = await serve({
			tokens: () => Promise.reject(new Error("the theme does not parse")),
			classCss: () => Promise.reject(new Error("the theme does not parse")),
		});
		const catalog = await call(brokenTheme, "catalog", {});
		expect(catalog.components.length).toBeGreaterThan(0);
		expect(catalog.theme).toEqual({
			kind: "failed",
			message: "the theme does not parse",
		});
	});

	it("answers no tokens and compiles no classes without a theme", async () => {
		const withoutTheme = await serve(undefined);
		expect((await call(withoutTheme, "catalog", {})).theme).toEqual({
			kind: "none",
		});
		await expect(
			call(withoutTheme, "classCss", { classes: ["bg-accent"] }),
		).rejects.toThrow("no Tailwind theme is configured");
	});
});
