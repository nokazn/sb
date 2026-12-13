import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import type * as TailwindNode from "@tailwindcss/node";
import {
	styleProperties,
	stylePropertyNames,
	type Token,
	type TokenKind,
	type Tokens,
} from "../style.ts";

/** The project's Tailwind. Each call reads the theme file again, so an edit of the theme shows. */
export type Tailwind = {
	readonly tokens: () => Promise<Tokens>;
	/** The CSS Tailwind generates for `classes`, for a canvas that shows classes no source holds yet. */
	readonly classCss: (classes: readonly string[]) => Promise<string>;
};

type DesignSystem = Awaited<
	ReturnType<typeof TailwindNode.__unstable__loadDesignSystem>
>;

type PostcssProcessor = (plugins: readonly unknown[]) => {
	process(
		css: string,
		options: { from: undefined },
	): PromiseLike<{ css: string }>;
};

/**
 * Tailwind as the project at `projectRoot` installs it, with the theme of `themeFile`: the CSS entry
 * for Tailwind 4, the config file for Tailwind 3. The installed `tailwindcss` decides the version.
 */
export function projectTailwind(
	projectRoot: string,
	themeFile: string,
): Tailwind {
	const projectRequire = createRequire(join(projectRoot, "package.json"));
	const path = resolve(projectRoot, themeFile);
	const installed = () => {
		const { version } = projectRequire("tailwindcss/package.json") as {
			version: string;
		};
		const major = version.split(".")[0];
		if (major === "4") return tailwind4(projectRequire, path, themeFile);
		if (major === "3") return tailwind3(projectRequire, path, themeFile);
		throw new Error(
			`the project installs tailwindcss ${version}; the mock editor reads Tailwind 3 and 4`,
		);
	};
	return {
		tokens: async () => installed().tokens(),
		classCss: async (classes) => installed().classCss(classes),
	};
}

function tailwind4(
	projectRequire: NodeJS.Require,
	path: string,
	themeFile: string,
): Tailwind {
	if (!path.endsWith(".css"))
		throw new Error(
			`Tailwind 4 reads its theme from a CSS entry, but the tailwind option names ${themeFile}`,
		);
	const tailwindNode = projectRequire(
		"@tailwindcss/node",
	) as typeof TailwindNode;
	const base = dirname(path);
	return {
		tokens: async () =>
			tokensOfDesignSystem(
				await tailwindNode.__unstable__loadDesignSystem(
					await readFile(path, "utf8"),
					{ base },
				),
			),
		classCss: async (classes) =>
			(
				await tailwindNode.compile(await readFile(path, "utf8"), {
					base,
					onDependency: () => {},
				})
			).build([...classes]),
	};
}

/**
 * The tokens of each registry property: the classes of its root in Tailwind's class list whose CSS
 * sets the property's CSS property. `bg-cover` and `text-shadow-lg` share a root with tokens but set
 * other properties, so the generated CSS decides, not the class name.
 */
function tokensOfDesignSystem(designSystem: DesignSystem): Tokens {
	const classList = designSystem.getClassList().map(([className]) => className);
	const found = stylePropertyNames.flatMap((property) => {
		const { root, kind, cssProperty } = styleProperties[property];
		const candidates = [
			root,
			...classList.filter((className) => className.startsWith(`${root}-`)),
		];
		const asts = designSystem.candidatesToAst(candidates);
		return candidates.flatMap((candidate, index) => {
			const declared = (asts[index] ?? [])
				.flatMap((node) => (node.kind === "rule" ? node.nodes : []))
				.find(
					(node) =>
						node.kind === "declaration" && node.property === cssProperty,
				);
			const value = declared?.kind === "declaration" ? declared.value : null;
			return value
				? [
						{
							kind,
							name:
								candidate === root
									? "DEFAULT"
									: candidate.slice(root.length + 1),
							value: inlineThemeVariables(value, designSystem),
						},
					]
				: [];
		});
	});
	const ofKind = (kind: TokenKind): Token[] => {
		const tokens = new Map<string, Token>();
		for (const token of found)
			if (token.kind === kind && !tokens.has(token.name))
				tokens.set(token.name, { name: token.name, value: token.value });
		return [...tokens.values()];
	};
	return {
		color: ofKind("color"),
		spacing: ofKind("spacing"),
		radius: ofKind("radius"),
		fontSize: ofKind("fontSize"),
	};
}

/** A theme that refers to itself in a loop would otherwise never finish inlining. */
const maximumReferenceDepth = 8;

/** The value with each theme variable replaced by its value, so it renders outside the canvas. */
function inlineThemeVariables(
	value: string,
	designSystem: DesignSystem,
	depth = 0,
): string {
	if (depth >= maximumReferenceDepth) return value;
	return value.replace(/var\((--[\w-]+)\)/g, (reference, name: string) => {
		const themeValue = designSystem.resolveThemeValue(name);
		return themeValue === undefined
			? reference
			: inlineThemeVariables(themeValue, designSystem, depth + 1);
	});
}

/** The keys of Tailwind 3's resolved theme that hold each kind of token. */
const themeKeys: { readonly [Kind in TokenKind]: string } = {
	color: "colors",
	spacing: "spacing",
	radius: "borderRadius",
	fontSize: "fontSize",
};

function tailwind3(
	projectRequire: NodeJS.Require,
	path: string,
	themeFile: string,
): Tailwind {
	if (path.endsWith(".css"))
		throw new Error(
			`Tailwind 3 reads its theme from its config file, but the tailwind option names ${themeFile}`,
		);
	const loadConfig = projectRequire("tailwindcss/loadConfig") as (
		path: string,
	) => object;
	const resolveConfig = projectRequire("tailwindcss/resolveConfig") as (
		config: object,
	) => { theme: Readonly<Record<string, unknown>> };
	const { default: flattenColorPalette } = projectRequire(
		"tailwindcss/lib/util/flattenColorPalette",
	) as { default: (colors: unknown) => Readonly<Record<string, unknown>> };
	const tailwindPlugin = projectRequire("tailwindcss") as (
		config: object,
	) => unknown;
	const postcss = createRequire(
		projectRequire.resolve("tailwindcss/package.json"),
	)("postcss") as PostcssProcessor;
	/** `loadConfig` goes through `require`, whose cache would keep the config as it was first read. */
	const currentConfig = () => {
		delete projectRequire.cache[path];
		return loadConfig(path);
	};
	return {
		tokens: async () => {
			const { theme } = resolveConfig(currentConfig());
			return {
				color: tokensOf(flattenColorPalette(theme[themeKeys.color])),
				spacing: tokensOf(theme[themeKeys.spacing]),
				radius: tokensOf(theme[themeKeys.radius]),
				fontSize: tokensOf(theme[themeKeys.fontSize]),
			};
		},
		classCss: async (classes) => {
			const config = {
				...currentConfig(),
				content: [{ raw: classes.join(" "), extension: "html" }],
				safelist: [],
			};
			const result = await postcss([tailwindPlugin(config)]).process(
				"@tailwind utilities;",
				{ from: undefined },
			);
			return result.css;
		},
	};
}

/**
 * The tokens of one key of a resolved Tailwind 3 theme. A font size may be a `[size, options]`
 * pair, and a value that is a function has no CSS value to show, so it is left out.
 */
function tokensOf(values: unknown): Token[] {
	if (typeof values !== "object" || values === null) return [];
	return Object.entries(values).flatMap(([name, value]: [string, unknown]) => {
		const css = Array.isArray(value) ? value[0] : value;
		return typeof css === "string" ? [{ name, value: css }] : [];
	});
}
