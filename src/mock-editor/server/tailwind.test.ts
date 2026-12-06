import { mkdir, mkdtemp, realpath, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { beforeEach, describe, expect, it } from "vitest";
import { projectTailwind } from "./tailwind.ts";

const sbRoot = fileURLToPath(new URL("../../..", import.meta.url));

/** A project with Tailwind 3 installed as `tailwindcss` and a config that extends the theme. */
async function createTailwind3Project(): Promise<string> {
	const root = await realpath(await mkdtemp(join(tmpdir(), "tailwind-3-")));
	await mkdir(join(root, "node_modules"));
	await symlink(
		await realpath(join(sbRoot, "node_modules/tailwindcss-v3")),
		join(root, "node_modules/tailwindcss"),
	);
	await writeFile(
		join(root, "tailwind.config.cjs"),
		`module.exports = {
	content: [],
	theme: {
		extend: {
			colors: { brand: { DEFAULT: "#123456", light: "#abcdef" } },
			borderRadius: { card: "12px" },
		},
	},
};
`,
	);
	return root;
}

describe("Tailwind 4, with the theme of sb's CSS entry", () => {
	const tailwind = projectTailwind(sbRoot, "src/styles.css");

	it("loads the tokens of each kind with the values Tailwind gives them", async () => {
		const tokens = await tailwind.tokens();
		expect(tokens.color).toEqual(
			expect.arrayContaining([
				{ name: "primary", value: "oklch(54.6% 0.245 262.881)" },
				{ name: "accent", value: "#f59e0b" },
				{ name: "red-500", value: "oklch(63.7% 0.237 25.331)" },
				{ name: "transparent", value: "transparent" },
			]),
		);
		expect(tokens.spacing).toEqual(
			expect.arrayContaining([
				{ name: "4", value: "calc(0.25rem * 4)" },
				{ name: "px", value: "1px" },
			]),
		);
		expect(tokens.radius).toEqual(
			expect.arrayContaining([
				{ name: "DEFAULT", value: "0.25rem" },
				{ name: "card", value: "0.5rem" },
				{ name: "lg", value: "0.5rem" },
			]),
		);
		expect(tokens.fontSize).toEqual(
			expect.arrayContaining([{ name: "xl", value: "1.25rem" }]),
		);
		const names = (kind: keyof typeof tokens) =>
			tokens[kind].map(({ name }) => name);
		expect(names("color")).not.toContain("cover");
		expect(names("fontSize")).not.toContain("shadow-lg");
		expect(names("fontSize")).not.toContain("primary");
		expect(names("radius")).not.toContain("t-lg");
	});

	it("compiles classes no source holds to CSS with the theme variables they use", async () => {
		const css = await tailwind.classCss(["bg-accent", "p-6", "hover:p-2"]);
		expect(css).toMatch(
			/\.bg-accent \{\s+background-color: var\(--color-accent\);/,
		);
		expect(css).toContain("--color-accent: #f59e0b;");
		expect(css).toMatch(/\.p-6 \{\s+padding: calc\(var\(--spacing\) \* 6\);/);
		expect(css).toContain(".hover\\:p-2:hover");
	});

	it("refuses a theme file that is not a CSS entry", async () => {
		await expect(
			projectTailwind(sbRoot, "tailwind.config.js").tokens(),
		).rejects.toThrow("Tailwind 4 reads its theme from a CSS entry");
	});
});

describe("Tailwind 3, with the theme of a config file", () => {
	let projectRoot: string;
	beforeEach(async () => {
		projectRoot = await createTailwind3Project();
	});

	it("loads the tokens of each kind from the resolved config", async () => {
		const tokens = await projectTailwind(
			projectRoot,
			"tailwind.config.cjs",
		).tokens();
		expect(tokens.color).toEqual(
			expect.arrayContaining([
				{ name: "brand", value: "#123456" },
				{ name: "brand-light", value: "#abcdef" },
				{ name: "red-500", value: "#ef4444" },
				{ name: "transparent", value: "transparent" },
			]),
		);
		expect(tokens.spacing).toEqual(
			expect.arrayContaining([
				{ name: "4", value: "1rem" },
				{ name: "px", value: "1px" },
			]),
		);
		expect(tokens.radius).toEqual(
			expect.arrayContaining([
				{ name: "DEFAULT", value: "0.25rem" },
				{ name: "card", value: "12px" },
			]),
		);
		expect(tokens.fontSize).toEqual(
			expect.arrayContaining([{ name: "xl", value: "1.25rem" }]),
		);
	});

	it("reads the config again after it changes", async () => {
		const tailwind = projectTailwind(projectRoot, "tailwind.config.cjs");
		const brand = async () =>
			(await tailwind.tokens()).color.find(({ name }) => name === "brand");
		expect(await brand()).toEqual({ name: "brand", value: "#123456" });
		await writeFile(
			join(projectRoot, "tailwind.config.cjs"),
			'module.exports = { content: [], theme: { extend: { colors: { brand: "#654321" } } } };\n',
		);
		expect(await brand()).toEqual({ name: "brand", value: "#654321" });
	});

	it("compiles classes no source holds to their utilities only", async () => {
		const css = await projectTailwind(
			projectRoot,
			"tailwind.config.cjs",
		).classCss(["bg-brand", "p-4", "text-[#abcdef]"]);
		expect(css).toMatch(/\.bg-brand \{[^}]*background-color: rgb\(18 52 86/);
		expect(css).toMatch(/\.p-4 \{\s+padding: 1rem/);
		expect(css).toContain(".text-\\[\\#abcdef\\]");
		expect(css).not.toContain("box-sizing");
	});

	it("refuses a CSS entry as the theme file", async () => {
		await expect(
			projectTailwind(projectRoot, "src/styles.css").tokens(),
		).rejects.toThrow("Tailwind 3 reads its theme from its config file");
	});
});
