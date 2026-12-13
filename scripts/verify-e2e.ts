/**
 * End-to-end check of on-canvas editing: starts `storybook dev`, drives headless Chrome through
 * edit, palette drop, prop edits, typing, move, undo, redo and save, then checks the saved CSF and
 * the rendered story. Then the board: frames at their saved places, a frame move that survives a
 * reload, copying a component story into a mock, and a save after the board moved the edited mock.
 * Then Tailwind: picking tokens and an arbitrary value shows on the canvas before the save, and the
 * saved className renders through the project's own Tailwind build. Screenshots and the saved diff
 * go to e2e-output/.
 */
import assert from "node:assert/strict";
import { type ChildProcess, spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { diff, isDeepStrictEqual } from "node:util";
import puppeteer, { type Frame, type Page } from "puppeteer-core";

const projectRoot = join(import.meta.dirname, "..");
const outputDirectory = join(projectRoot, "e2e-output");
const mockDirectory = join(projectRoot, "mocks/__e2e__");
const mockPath = join(mockDirectory, "Checkout.stories.tsx");
/** The mock the e2e copies from `Components/Button` `Danger`. */
const duplicateName = "E2EDuplicate";
const duplicatePath = join(projectRoot, `mocks/${duplicateName}.stories.tsx`);
const buttonStoriesPath = join(
	projectRoot,
	"src/components/Button.stories.tsx",
);
/**
 * The mock the e2e styles. It sits outside the gitignored `mocks/__e2e__/`, because Tailwind's
 * scanner skips ignored files and the saved classes must reach Tailwind's own build.
 */
const styledPath = join(projectRoot, "mocks/E2EStyled.stories.tsx");
const styledStoryId = "mocks-e2e-styled--default";
const styledSource = `import type { Meta, StoryObj } from "@storybook/react-vite";
import { Button } from "../src/components/Button.tsx";
import { Card } from "../src/components/Card.tsx";
import { Stack } from "../src/components/Stack.tsx";

const meta = { title: "Mocks/E2E Styled" } satisfies Meta;
export default meta;

export const Default: StoryObj = {
	parameters: { board: { position: { x: 0, y: 1200 } } },
	render: () => (
		<Stack direction="vertical" gap={12}>
			<Card
				title="Styled"
				className="shadow-sm hover:bg-slate-100 bg-white p-2 ring-1"
			>
				<Button label="Raw" className="font-bold" />
			</Card>
		</Stack>
	),
};
`;
/** A module inside the components globs that no story uses, like an app's entry module. */
const entryDirectory = join(projectRoot, "src/components/__e2e__");
const entryPath = join(entryDirectory, "main.tsx");
const entrySource = `(window as { entryRan?: boolean }).entryRan = true;
`;
const port = Number(process.env.E2E_PORT ?? 6206);
const baseUrl = `http://localhost:${port}`;
const storyId = "mocks-e2e-checkout--default";
const otherStoryId = "mocks-e2e-checkout--other";
const boardStoryId = "mocks-board--mocks-board";
const duplicateStoryId = "mocks-e2eduplicate--default";
const chromePath =
	process.env.CHROME_PATH ??
	"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";

const original = `import type { Meta, StoryObj } from "@storybook/react-vite";
import { Button } from "../../src/components/Button.tsx";
import { Card } from "../../src/components/Card.tsx";
import { Stack } from "../../src/components/Stack.tsx";

const meta = {
	title: "Mocks/E2E Checkout",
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
	parameters: { board: { position: { x: 0, y: 400 } } },
	render: () => (
		<Stack direction="vertical" gap={12}>
			<Card title="Checkout">
				<Stack direction="horizontal" gap={8}>
					<Button label="Pay" variant="primary" />
					<Button label="Cancel" variant="secondary" />
				</Stack>
			</Card>
			<Button label="Help" variant="secondary" />
		</Stack>
	),
};

export const Other: StoryObj = {
	parameters: { board: { position: { x: 480, y: 400 } } },
	render: () => <Button label="Other" variant="primary" />,
};
`;

const expectedSaved = original
	.replace(
		'import { Stack } from "../../src/components/Stack.tsx";',
		'import { Stack } from "../../src/components/Stack.tsx";\nimport { Text } from "../../src/components/Text.tsx";',
	)
	.replace(
		[
			'\t\t\t\t\t<Button label="Pay" variant="primary" />',
			'\t\t\t\t\t<Button label="Cancel" variant="secondary" />',
			"\t\t\t\t</Stack>",
			"\t\t\t</Card>",
			'\t\t\t<Button label="Help" variant="secondary" />',
		].join("\n"),
		[
			'\t\t\t\t\t<Button label="Pay" variant="danger" />',
			"\t\t\t\t\t<Text>Text</Text>",
			'\t\t\t\t\t<Button label="Cancel" variant="secondary" />',
			'\t\t\t\t\t<Button label="Help" variant="secondary" />',
			"\t\t\t\t</Stack>",
			"\t\t\t</Card>",
		].join("\n"),
	);

const sleep = (milliseconds: number) =>
	new Promise((resolve) => setTimeout(resolve, milliseconds));

const log = (step: string, value?: unknown) =>
	console.log(
		value === undefined ? `- ${step}` : `- ${step}: ${JSON.stringify(value)}`,
	);

async function startStorybook(): Promise<ChildProcess> {
	const server = spawn(
		"pnpm",
		[
			"exec",
			"storybook",
			"dev",
			"--ci",
			"--port",
			String(port),
			"--exact-port",
		],
		{ cwd: projectRoot, detached: true, stdio: "ignore" },
	);
	for (let attempt = 0; attempt < 120; attempt++) {
		const ready = await fetch(`${baseUrl}/index.json`).then(
			(response) => response.ok,
			() => false,
		);
		if (ready) return server;
		await sleep(1000);
	}
	stopStorybook(server);
	throw new Error("storybook dev did not start");
}

function stopStorybook(server: ChildProcess) {
	if (server.pid !== undefined) process.kill(-server.pid, "SIGTERM");
}

type Box = { x: number; y: number; width: number; height: number };

const center = (box: Box) => ({
	x: box.x + box.width / 2,
	y: box.y + box.height / 2,
});

async function boxesIn(page: Page, frame: Frame, selector: string) {
	const frameBox = await (
		await page.$("#storybook-preview-iframe")
	)?.boundingBox();
	assert.ok(frameBox, "the preview iframe has no box");
	const boxes = await frame.$$eval(selector, (elements) =>
		elements.map((element) => {
			const rect = element.getBoundingClientRect();
			return { x: rect.x, y: rect.y, width: rect.width, height: rect.height };
		}),
	);
	return boxes.map((box) => ({
		...box,
		x: box.x + frameBox.x,
		y: box.y + frameBox.y,
	}));
}

async function boxOfButton(page: Page, frame: Frame, label: string) {
	const labels = await frame.$$eval("button.button", (buttons) =>
		buttons.map((button) => button.textContent),
	);
	const index = labels.indexOf(label);
	assert.ok(
		index >= 0,
		`no button ${label} on the canvas (${labels.join(", ")})`,
	);
	const box = (await boxesIn(page, frame, "button.button"))[index];
	assert.ok(box);
	return box;
}

/** What the canvas shows: buttons in order with their variant, texts, and each stack's direction. */
const layoutOf = (frame: Frame) =>
	frame.evaluate(() => ({
		rows: [...document.querySelectorAll("div.stack")].map((stack) => ({
			direction: getComputedStyle(stack).flexDirection,
			items: [...stack.children].map(
				(child) =>
					`${child.tagName.toLowerCase()}${
						child.classList.contains("button")
							? `:${child.textContent}:${[...child.classList].find((name) => name.startsWith("button-"))}`
							: `:${child.textContent}`
					}`,
			),
		})),
		theme: document.querySelector("[data-theme]")?.getAttribute("data-theme"),
		metaDecorator: document.querySelector("[data-meta-decorator]") !== null,
	}));

async function drag(
	page: Page,
	from: { x: number; y: number },
	to: { x: number; y: number },
	screenshot?: string,
) {
	await page.mouse.move(from.x, from.y);
	await page.mouse.down();
	const steps = 20;
	for (let step = 1; step <= steps; step++) {
		await page.mouse.move(
			from.x + ((to.x - from.x) * step) / steps,
			from.y + ((to.y - from.y) * step) / steps,
		);
		await sleep(20);
	}
	await sleep(200);
	if (screenshot)
		await page.screenshot({ path: join(outputDirectory, screenshot) });
	await page.mouse.up();
	await sleep(400);
}

const panelText = (page: Page, testId: string) =>
	page.$eval(`[data-testid=${testId}]`, (element) => element.textContent ?? "");

async function waitForPanelText(page: Page, testId: string, expected: string) {
	await page.waitForFunction(
		(id, text) =>
			document.querySelector(`[data-testid=${id}]`)?.textContent === text,
		{ timeout: 30_000 },
		testId,
		expected,
	);
}

type Layout = Awaited<ReturnType<typeof layoutOf>>;

/** Wait until the canvas shows `expected`: canvas updates travel over the channel. */
async function expectLayout(frame: Frame, expected: Layout, step: string) {
	let actual = await layoutOf(frame);
	for (
		let attempt = 0;
		attempt < 50 && !isDeepStrictEqual(actual, expected);
		attempt++
	) {
		await sleep(100);
		actual = await layoutOf(frame);
	}
	assert.deepEqual(actual, expected, step);
	log(step, actual.rows);
}

const rows = (outer: readonly string[], inner: readonly string[]): Layout => ({
	rows: [
		{ direction: "column", items: [...outer] },
		{ direction: "row", items: [...inner] },
	],
	theme: "dark",
	metaDecorator: true,
});

const pay = (variant: string, label = "Pay") =>
	`button:${label}:button-${variant}`;
const cancel = "button:Cancel:button-secondary";
const help = "button:Help:button-secondary";
const text = "p:Text";

type Dialogs = {
	readonly messages: string[];
	/** Accept confirmations instead of dismissing them. */
	accepts: boolean;
};

function answerDialogs(page: Page): Dialogs {
	const dialogs: Dialogs = { messages: [], accepts: false };
	page.on("dialog", (dialog) => {
		dialogs.messages.push(dialog.message());
		void (dialogs.accepts ? dialog.accept() : dialog.dismiss());
	});
	return dialogs;
}

async function run(page: Page, dialogs: Dialogs) {
	await page.goto(`${baseUrl}/?path=/story/${storyId}&globals=theme:dark`, {
		waitUntil: "domcontentloaded",
	});
	const frameHandle = await page.waitForSelector("#storybook-preview-iframe", {
		timeout: 120_000,
	});
	const frame = await frameHandle?.contentFrame();
	assert.ok(frame, "no preview frame");
	await frame.waitForSelector("section.card", { timeout: 120_000 });
	const normal = rows(
		["section:CheckoutPayCancel", help],
		[pay("primary"), cancel],
	);
	await expectLayout(frame, normal, "normal render");
	await page.screenshot({ path: join(outputDirectory, "0-normal.png") });

	await page.waitForSelector("[data-testid=mock-edit-toggle]", {
		timeout: 60_000,
	});
	await page.click("[data-testid=mock-edit-toggle]");
	await frame.waitForSelector("[data-mock-editor-overlay]", {
		timeout: 30_000,
	});
	await waitForPanelText(page, "mock-status", "Saved");
	await expectLayout(
		frame,
		normal,
		"edit mode renders the same, decorators and theme included",
	);
	await page.screenshot({ path: join(outputDirectory, "1-edit-mode.png") });
	assert.equal(
		await frame.evaluate(
			() => (window as { entryRan?: boolean }).entryRan ?? false,
		),
		false,
		"the canvas ran a module that is not a placed component",
	);

	const palette = await (await page.$("[data-palette=Text]"))?.boundingBox();
	assert.ok(palette, "no Text in the palette");
	const payBox = await boxOfButton(page, frame, "Pay");
	const cancelBox = await boxOfButton(page, frame, "Cancel");
	await drag(
		page,
		center(palette),
		{ x: (payBox.x + payBox.width + cancelBox.x) / 2, y: center(cancelBox).y },
		"2-palette-drag.png",
	);
	await expectLayout(
		frame,
		rows(
			["section:CheckoutPayTextCancel", help],
			[pay("primary"), text, cancel],
		),
		"palette drop into the horizontal Stack",
	);
	const [textBox] = await boxesIn(page, frame, "p.text");
	assert.ok(
		textBox &&
			textBox.x > payBox.x &&
			Math.abs(center(textBox).y - center(payBox).y) < payBox.height,
		"the inserted text is not on the row",
	);

	await page.click(`[data-item-id="${otherStoryId}"]`);
	await frame.waitForFunction(
		() =>
			document.querySelector("[data-mock-editor-overlay]") === null &&
			document.querySelector("button.button")?.textContent === "Other",
		{ timeout: 30_000 },
	);
	assert.deepEqual(dialogs.messages, [], "switching stories asked a question");
	log("another story renders normally and keeps the unsaved edits aside");
	await page.click(`[data-item-id="${storyId}"]`);
	await frame.waitForSelector("[data-mock-editor-overlay]", {
		timeout: 30_000,
	});
	await expectLayout(
		frame,
		rows(
			["section:CheckoutPayTextCancel", help],
			[pay("primary"), text, cancel],
		),
		"coming back to the story resumes editing with the unsaved edits",
	);
	assert.equal(await panelText(page, "mock-status"), "Unsaved changes");
	await page.click("[data-testid=mock-edit-toggle]");
	assert.deepEqual(
		dialogs.messages.splice(0),
		["Discard the unsaved changes?"],
		"done with unsaved edits does not ask",
	);
	await expectLayout(
		frame,
		rows(
			["section:CheckoutPayTextCancel", help],
			[pay("primary"), text, cancel],
		),
		"declining to discard keeps editing",
	);

	await page.mouse.click(center(payBox).x, center(payBox).y);
	await waitForPanelText(page, "mock-selection", "<Button> Pay");
	await page.select("select[data-prop=variant]", "danger");
	await page.click("input[data-prop=label]");
	await page.keyboard.press("End");
	await page.keyboard.type(" now");
	await page.click("[data-testid=mock-status]");
	await expectLayout(
		frame,
		rows(
			["section:CheckoutPay nowTextCancel", help],
			[pay("danger", "Pay now"), text, cancel],
		),
		"variant from the panel and a label typed key by key",
	);
	await page.screenshot({ path: join(outputDirectory, "3-props-edited.png") });
	await page.click("[data-testid=mock-undo]");
	const afterProps = rows(
		["section:CheckoutPayTextCancel", help],
		[pay("danger"), text, cancel],
	);
	await expectLayout(
		frame,
		afterProps,
		"one undo reverts the whole typed label",
	);

	const helpBox = await boxOfButton(page, frame, "Help");
	const cancelInRow = await boxOfButton(page, frame, "Cancel");
	await drag(
		page,
		center(helpBox),
		{ x: cancelInRow.x + cancelInRow.width + 24, y: center(cancelInRow).y },
		"4-moving.png",
	);
	const moved = rows(
		["section:CheckoutPayTextCancelHelp"],
		[pay("danger"), text, cancel, help],
	);
	await expectLayout(frame, moved, "move Help into the row on the canvas");
	await page.click("[data-testid=mock-undo]");
	await expectLayout(frame, afterProps, "undo the move");
	await page.click("[data-testid=mock-redo]");
	await expectLayout(frame, moved, "redo the move");

	const cancelBeforeSave = await boxOfButton(page, frame, "Cancel");
	await page.mouse.click(
		center(cancelBeforeSave).x,
		center(cancelBeforeSave).y,
	);
	await waitForPanelText(page, "mock-selection", "<Button> Cancel");
	assert.equal(await panelText(page, "mock-status"), "Unsaved changes");
	await page.click("[data-testid=mock-save]");
	await waitForPanelText(page, "mock-status", "Saved");
	await sleep(2000);
	const saved = await readFile(mockPath, "utf8");
	await writeFile(join(outputDirectory, "saved.stories.tsx"), saved);
	const changes = diff(original.split("\n"), saved.split("\n")).flatMap(
		([kind, line]) =>
			kind === 1 ? [`-${line}`] : kind === -1 ? [`+${line}`] : [],
	);
	await writeFile(
		join(outputDirectory, "saved.diff"),
		`${changes.join("\n")}\n`,
	);
	log("saved diff", changes);
	assert.equal(saved, expectedSaved, "the saved CSF is not the expected one");

	await expectLayout(
		frame,
		moved,
		"the canvas after the save and the preview reload",
	);
	assert.equal(await panelText(page, "mock-selection"), "<Button> Cancel");
	const selectionBox = (
		await boxesIn(page, frame, "[data-mock-editor-selection]")
	)[0];
	const cancelAfterSave = await boxOfButton(page, frame, "Cancel");
	assert.ok(
		selectionBox &&
			Math.abs(selectionBox.x - cancelAfterSave.x) < 3 &&
			Math.abs(selectionBox.width - cancelAfterSave.width) < 3,
		"the selection box does not frame Cancel after the save",
	);
	log("selection survives the save", await panelText(page, "mock-selection"));
	await page.screenshot({ path: join(outputDirectory, "5-after-save.png") });
	await page.click("[data-testid=mock-undo]");
	await expectLayout(frame, afterProps, "undo across the save");
	await page.click("[data-testid=mock-redo]");
	await expectLayout(frame, moved, "redo across the save");
	await waitForPanelText(page, "mock-status", "Saved");

	await page.click("[data-testid=mock-undo]");
	await waitForPanelText(page, "mock-status", "Unsaved changes");
	dialogs.accepts = true;
	await page.click("[data-testid=mock-edit-toggle]");
	assert.deepEqual(dialogs.messages.splice(0), [
		"Discard the unsaved changes?",
	]);
	await frame.waitForFunction(
		() => document.querySelector("[data-mock-editor-overlay]") === null,
		{ timeout: 30_000 },
	);
	await expectLayout(
		frame,
		moved,
		"done discards the unsaved undo and renders the saved file",
	);
	await page.screenshot({ path: join(outputDirectory, "6-done.png") });
}

type Position = { x: number; y: number };

const previewFrame = async (page: Page) => {
	const handle = await page.waitForSelector("#storybook-preview-iframe", {
		timeout: 120_000,
	});
	const frame = await handle?.contentFrame();
	assert.ok(frame, "no preview frame");
	return frame;
};

/** The board's frames by story id, at the place their style gives them on the board. */
const framesOnBoard = (frame: Frame) =>
	frame.$$eval("[data-board-frame]", (elements) =>
		Object.fromEntries(
			elements.map((element) => [
				element.getAttribute("data-board-frame"),
				{
					x: Number.parseFloat((element as HTMLElement).style.left),
					y: Number.parseFloat((element as HTMLElement).style.top),
				},
			]),
		),
	);

/** Wait until the board shows `storyIds` and every frame has rendered its story. */
async function waitForBoard(frame: Frame, storyIds: readonly string[]) {
	await frame.waitForFunction(
		(ids: readonly string[]) => {
			const frames = [...document.querySelectorAll("[data-board-frame]")];
			const shown = frames.map((element) =>
				element.getAttribute("data-board-frame"),
			);
			return (
				ids.every((id) => shown.includes(id)) &&
				frames.every(
					(element) =>
						(element
							.querySelector("iframe")
							?.contentDocument?.querySelector("#storybook-root")
							?.childElementCount ?? 0) > 0,
				)
			);
		},
		{ timeout: 120_000 },
		storyIds,
	);
}

const boardZoom = (frame: Frame) =>
	frame.$eval("[data-board-frame]", (element) =>
		Number(
			/scale\(([^)]+)\)/.exec(
				(element.parentElement as HTMLElement).style.transform,
			)?.[1],
		),
	);

/** The position of the first story of a CSF file, as its `parameters.board.position` says. */
async function firstPositionIn(path: string): Promise<Position> {
	const match = /position: \{ x: (-?\d+), y: (-?\d+) \}/.exec(
		await readFile(path, "utf8"),
	);
	assert.ok(match, `${path} has no board position`);
	return { x: Number(match[1]), y: Number(match[2]) };
}

/** Drag a frame by its body by `offset` screen pixels; answers where the board puts it. */
async function dragFrame(
	page: Page,
	frame: Frame,
	id: string,
	offset: Position,
	from: Position,
) {
	const [box] = await boxesIn(page, frame, `[data-board-frame="${id}"]`);
	assert.ok(box, `no frame ${id} on the board`);
	const start = {
		x: Math.round(box.x + box.width / 2),
		y: Math.round(box.y + box.height / 2),
	};
	const zoom = await boardZoom(frame);
	await drag(page, start, { x: start.x + offset.x, y: start.y + offset.y });
	return {
		x: Math.round(from.x + offset.x / zoom),
		y: Math.round(from.y + offset.y / zoom),
	};
}

async function waitForPosition(path: string, expected: Position) {
	for (let attempt = 0; attempt < 100; attempt++) {
		if (isDeepStrictEqual(await firstPositionIn(path), expected)) return;
		await sleep(200);
	}
	assert.deepEqual(
		await firstPositionIn(path),
		expected,
		`${path} did not move`,
	);
}

const sampleFrames: Readonly<Record<string, Position>> = {
	"mocks-login--default": { x: 0, y: 0 },
	"mocks-dashboard--default": { x: 480, y: 0 },
	"mocks-settings--default": { x: 960, y: 0 },
	[otherStoryId]: { x: 480, y: 400 },
};

async function runBoard(page: Page, dialogs: Dialogs) {
	await page.goto(
		`${baseUrl}/?path=/story/${boardStoryId}&globals=theme:dark`,
		{
			waitUntil: "domcontentloaded",
		},
	);
	let frame = await previewFrame(page);
	const saved = await firstPositionIn(mockPath);
	const expected = { ...sampleFrames, [storyId]: saved };
	await waitForBoard(frame, Object.keys(expected));
	assert.deepEqual(
		await framesOnBoard(frame),
		expected,
		"the board does not show every mock at its saved position",
	);
	log("board shows every mock at its saved position", expected);
	await page.screenshot({ path: join(outputDirectory, "7-board.png") });

	const moved = await dragFrame(page, frame, storyId, { x: 0, y: 200 }, saved);
	await waitForPosition(mockPath, moved);
	log("dragging a frame writes its position", moved);
	await page.reload({ waitUntil: "domcontentloaded" });
	frame = await previewFrame(page);
	await waitForBoard(frame, [storyId]);
	assert.deepEqual(
		(await framesOnBoard(frame))[storyId],
		moved,
		"the moved frame is not at its new position after a reload",
	);
	log("the moved frame keeps its position after a reload");
	await page.screenshot({ path: join(outputDirectory, "8-board-moved.png") });

	const buttonStories = await readFile(buttonStoriesPath, "utf8");
	await page.goto(
		`${baseUrl}/?path=/story/components-button--danger&globals=theme:dark`,
		{ waitUntil: "domcontentloaded" },
	);
	await page.waitForSelector(
		"[data-testid=mock-duplicate]:not([aria-disabled=true])",
		{
			timeout: 60_000,
		},
	);
	await page.click("[data-testid=mock-duplicate]");
	await page.waitForSelector("[data-testid=mock-duplicate-name]", {
		timeout: 30_000,
	});
	await page.click("[data-testid=mock-duplicate-name]", { count: 3 });
	await page.keyboard.type(duplicateName);
	await page.select("[data-testid=mock-duplicate-container]", "Stack");
	await page.screenshot({
		path: join(outputDirectory, "9-duplicate-form.png"),
	});
	await page.click("[data-testid=mock-duplicate-create]");
	await page.waitForFunction(
		(id) => location.search.includes(`/story/${id}`),
		{ timeout: 60_000 },
		duplicateStoryId,
	);
	frame = await previewFrame(page);
	await frame.waitForSelector("[data-mock-editor-overlay]", {
		timeout: 60_000,
	});
	await waitForPanelText(page, "mock-status", "Saved");
	assert.deepEqual(dialogs.messages, [], "duplicating asked a question");
	const duplicateLayout = (items: readonly string[]): Layout => ({
		rows: [{ direction: "column", items: [...items] }],
		theme: "dark",
		metaDecorator: false,
	});
	await expectLayout(
		frame,
		duplicateLayout(["button:Delete:button-danger"]),
		"duplicating an args-only story opens the copy inside the picked Stack",
	);
	await page.screenshot({
		path: join(outputDirectory, "10-duplicate-editing.png"),
	});
	const deleteBox = await boxOfButton(page, frame, "Delete");
	await page.mouse.click(center(deleteBox).x, center(deleteBox).y);
	await waitForPanelText(page, "mock-selection", "<Button> Delete");
	await page.click("input[data-prop=label]", { count: 3 });
	await page.keyboard.type("Remove");
	await page.click("[data-testid=mock-status]");
	await page.click("[data-palette=Text]");
	await expectLayout(
		frame,
		duplicateLayout(["button:Remove:button-danger", text]),
		"a Text placed beside the copied Button",
	);
	await page.click("[data-testid=mock-save]");
	await waitForPanelText(page, "mock-status", "Saved");
	const rightmost = Object.values({ ...sampleFrames, [storyId]: moved }).reduce(
		(best, position) => (position.x > best.x ? position : best),
	);
	assert.equal(
		await readFile(duplicatePath, "utf8"),
		[
			'import type { Meta, StoryObj } from "@storybook/react-vite";',
			'import { Button } from "../src/components/Button";',
			'import { Stack } from "../src/components/Stack";',
			'import { Text } from "../src/components/Text";',
			"",
			`const meta = { title: "Mocks/${duplicateName}" } satisfies Meta;`,
			"export default meta;",
			"",
			"export const Default: StoryObj = {",
			`\tparameters: { board: { position: { x: ${rightmost.x + 480}, y: ${rightmost.y} } } },`,
			"\trender: () => (",
			"\t\t<Stack>",
			'\t\t\t<Button label="Remove" variant="danger" disabled />',
			"\t\t\t<Text>Text</Text>",
			"\t\t</Stack>",
			"\t),",
			"};",
			"",
		].join("\n"),
		"the duplicated mock is not the expected one",
	);
	assert.equal(
		await readFile(buttonStoriesPath, "utf8"),
		buttonStories,
		"duplicating changed the original story",
	);
	log(
		"the duplicated mock, with a Text beside the Button, is saved; the original is unchanged",
	);
	await page.screenshot({
		path: join(outputDirectory, "11-duplicate-saved.png"),
	});

	await page.click(`[data-item-id="${boardStoryId}"]`);
	await waitForBoard(frame, [storyId, duplicateStoryId]);
	await frame.click(`[data-board-frame="${storyId}"] [data-board-open]`);
	await page.waitForFunction(
		(id) => location.search.includes(`/story/${id}`),
		{ timeout: 60_000 },
		storyId,
	);
	await frame.waitForSelector("section.card", { timeout: 60_000 });
	await page.click("[data-testid=mock-edit-toggle]");
	await frame.waitForSelector("[data-mock-editor-overlay]", {
		timeout: 30_000,
	});
	await waitForPanelText(page, "mock-status", "Saved");
	const cancelBox = await boxOfButton(page, frame, "Cancel");
	await page.mouse.click(center(cancelBox).x, center(cancelBox).y);
	await waitForPanelText(page, "mock-selection", "<Button> Cancel");
	await page.select("select[data-prop=variant]", "danger");
	await waitForPanelText(page, "mock-status", "Unsaved changes");

	await page.click(`[data-item-id="${boardStoryId}"]`);
	await waitForBoard(frame, [storyId]);
	const movedAgain = await dragFrame(
		page,
		frame,
		storyId,
		{ x: -40, y: 40 },
		moved,
	);
	await waitForPosition(mockPath, movedAgain);
	log("the board moves a mock with unsaved edits", movedAgain);
	await page.screenshot({
		path: join(outputDirectory, "12-board-move-while-editing.png"),
	});
	await frame.click(`[data-board-frame="${storyId}"] [data-board-edit]`);
	await frame.waitForSelector("[data-mock-editor-overlay]", {
		timeout: 60_000,
	});
	await waitForPanelText(page, "mock-status", "Unsaved changes");
	await page.click("[data-testid=mock-save]");
	await waitForPanelText(page, "mock-status", "Saved");
	assert.equal(
		await readFile(mockPath, "utf8"),
		expectedSaved
			.replace("{ x: 0, y: 400 }", `{ x: ${movedAgain.x}, y: ${movedAgain.y} }`)
			.replace(
				'<Button label="Cancel" variant="secondary" />',
				'<Button label="Cancel" variant="danger" />',
			),
		"the save after the board move lost one of the changes",
	);
	assert.deepEqual(dialogs.messages, [], "the board flow asked a question");
	log("the save after the board move keeps both changes without a conflict");
	await page.screenshot({
		path: join(outputDirectory, "13-saved-after-move.png"),
	});
}

/** Wait until Storybook's index lists the story, as it does a while after its file appears. */
async function waitForIndexed(id: string) {
	for (let attempt = 0; attempt < 120; attempt++) {
		const index = (await fetch(`${baseUrl}/index.json`).then((response) =>
			response.json(),
		)) as { entries: Record<string, unknown> };
		if (id in index.entries) return;
		await sleep(500);
	}
	throw new Error(`Storybook did not index ${id}`);
}

async function waitForStyle(
	frame: Frame,
	selector: string,
	expected: Readonly<Record<string, string>>,
	step: string,
) {
	const read = () =>
		frame.$eval(
			selector,
			(element, properties) => {
				const style = getComputedStyle(element);
				return Object.fromEntries(
					properties.map((property) => [
						property,
						style.getPropertyValue(property),
					]),
				);
			},
			Object.keys(expected),
		);
	let actual = await read();
	for (
		let attempt = 0;
		attempt < 100 && !isDeepStrictEqual(actual, expected);
		attempt++
	) {
		await sleep(100);
		actual = await read();
	}
	assert.deepEqual(actual, expected, step);
	log(step, actual);
}

/**
 * Which style sheets of the canvas have a rule for `selector`: the editor's sheet of picked classes,
 * or the project's own Tailwind build.
 */
const sheetsWithRule = (frame: Frame, selector: string) =>
	frame.evaluate((wanted) => {
		const hasRule = (rules: CSSRuleList): boolean =>
			[...rules].some(
				(rule) =>
					(rule instanceof CSSStyleRule && rule.selectorText === wanted) ||
					("cssRules" in rule && hasRule(rule.cssRules as CSSRuleList)),
			);
		return [...document.styleSheets]
			.filter((sheet) => hasRule(sheet.cssRules))
			.map((sheet) =>
				(sheet.ownerNode as HTMLElement | null)?.hasAttribute(
					"data-mock-editor-classes",
				)
					? "editor"
					: "project",
			);
	}, selector);

async function runStyles(page: Page) {
	await writeFile(styledPath, styledSource);
	await waitForIndexed(styledStoryId);
	await page.goto(`${baseUrl}/?path=/story/${styledStoryId}`, {
		waitUntil: "domcontentloaded",
	});
	const frame = await previewFrame(page);
	await frame.waitForSelector("section.card", { timeout: 120_000 });
	assert.deepEqual(
		await sheetsWithRule(frame, ".bg-accent"),
		[],
		"bg-accent has CSS before anything uses it",
	);
	await page.waitForSelector("[data-testid=mock-edit-toggle]", {
		timeout: 60_000,
	});
	await page.click("[data-testid=mock-edit-toggle]");
	await frame.waitForSelector("[data-mock-editor-overlay]", {
		timeout: 30_000,
	});
	await waitForPanelText(page, "mock-status", "Saved");

	const [titleBox] = await boxesIn(page, frame, "h3.card-title");
	assert.ok(titleBox, "no card title on the canvas");
	await page.mouse.click(center(titleBox).x, center(titleBox).y);
	await waitForPanelText(page, "mock-selection", "<Card> Styled");
	await page.select("select[data-style=background]", "accent");
	await page.select("select[data-style=padding]", "6");
	await waitForStyle(
		frame,
		"section.card",
		{ "background-color": "rgb(245, 158, 11)", "padding-top": "24px" },
		"the picked background and padding tokens show on the canvas before the save",
	);
	assert.deepEqual(
		await sheetsWithRule(frame, ".bg-accent"),
		["editor"],
		"the canvas does not take bg-accent from the editor's compiled CSS",
	);
	await page.screenshot({ path: join(outputDirectory, "14-style-tokens.png") });

	const rawBox = await boxOfButton(page, frame, "Raw");
	await page.mouse.click(center(rawBox).x, center(rawBox).y);
	await waitForPanelText(page, "mock-selection", "<Button> Raw");
	await page.click("input[data-style-raw=background]");
	await page.keyboard.type("#123456");
	await page.click("[data-testid=mock-status]");
	await waitForStyle(
		frame,
		"button.button",
		{ "background-color": "rgb(18, 52, 86)" },
		"an arbitrary background color shows on the canvas before the save",
	);
	await page.screenshot({ path: join(outputDirectory, "15-style-raw.png") });

	await page.click("[data-testid=mock-save]");
	await waitForPanelText(page, "mock-status", "Saved");
	const saved = await readFile(styledPath, "utf8");
	await writeFile(join(outputDirectory, "styled.stories.tsx"), saved);
	assert.equal(
		saved,
		styledSource
			.replace("bg-white p-2", "bg-accent p-6")
			.replace('className="font-bold"', 'className="font-bold bg-[#123456]"'),
		"the saved className keeps the other classes in place and adds the arbitrary value",
	);
	log("saved classNames", saved.match(/className="[^"]*"/g));

	await page.click("[data-testid=mock-edit-toggle]");
	await frame.waitForFunction(
		() =>
			document.querySelector("[data-mock-editor-overlay]") === null &&
			document.querySelector("style[data-mock-editor-classes]") === null,
		{ timeout: 30_000 },
	);
	await waitForStyle(
		frame,
		"section.card",
		{ "background-color": "rgb(245, 158, 11)", "padding-top": "24px" },
		"the saved story renders the tokens through the project's Tailwind build",
	);
	await waitForStyle(
		frame,
		"button.button",
		{ "background-color": "rgb(18, 52, 86)" },
		"the saved story renders the arbitrary value",
	);
	assert.deepEqual(await sheetsWithRule(frame, ".bg-accent"), ["project"]);
	await page.screenshot({ path: join(outputDirectory, "16-style-done.png") });
}

async function main() {
	assert.ok(
		existsSync(chromePath),
		`Chrome not found at ${chromePath}; set CHROME_PATH`,
	);
	await mkdir(outputDirectory, { recursive: true });
	await mkdir(mockDirectory, { recursive: true });
	await mkdir(entryDirectory, { recursive: true });
	await writeFile(entryPath, entrySource);
	await writeFile(mockPath, original);
	await rm(duplicatePath, { force: true });
	await rm(styledPath, { force: true });
	const server = await startStorybook();
	const browser = await puppeteer.launch({
		executablePath: chromePath,
		headless: true,
		defaultViewport: { width: 1400, height: 900 },
	});
	const errors: string[] = [];
	try {
		const page = await browser.newPage();
		page.on("pageerror", (error) => errors.push(String(error)));
		const dialogs = answerDialogs(page);
		await run(page, dialogs);
		await runBoard(page, dialogs);
		await runStyles(page);
		assert.deepEqual(errors, [], "the page threw");
		console.log(`e2e passed; screenshots in ${outputDirectory}`);
	} finally {
		await browser.close();
		stopStorybook(server);
		await rm(mockDirectory, { recursive: true, force: true });
		await rm(duplicatePath, { force: true });
		await rm(styledPath, { force: true });
		await rm(entryDirectory, { recursive: true, force: true });
	}
}

await main();
