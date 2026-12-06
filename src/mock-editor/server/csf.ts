import { createHash } from "node:crypto";
import { posix } from "node:path";
import {
	type CsfFile,
	type CsfObject,
	collectImportBindings,
	type ESTree as E,
	lineIndent,
	loadCsf,
	printCsf,
	reindent,
} from "storybook/internal/csf-tools";
import {
	type ElementNode,
	type Literal,
	type MockFile,
	type MockStory,
	type Node,
	type NodeId,
	offsetNodeId,
	type Position,
	type ProjectPath,
	type PropValue,
	temporaryNodeId,
	type UnsupportedStory,
} from "../model.ts";
import type { MoveStoryParams } from "../protocol.ts";
import { componentsOf } from "../tree.ts";

export type CsfOptions = {
	/**
	 * Resolve an import, as a {@link ProjectPath} with or without its file extension, to the module
	 * it names with its extension. Undefined when that module holds no components the editor can place.
	 */
	readonly componentModule: (importPath: string) => string | undefined;
};

/** The file extension of a JavaScript or TypeScript module, written or left out in an import. */
export const moduleExtension = /\.[cm]?[jt]sx?$/;

export type ReadResult = {
	readonly file: MockFile;
	readonly unsupported: readonly UnsupportedStory[];
};

export type WriteResult =
	| { readonly kind: "written"; readonly source: string }
	| { readonly kind: "conflict" };

export const hashSource = (source: string) =>
	createHash("sha256").update(source).digest("hex").slice(0, 16);

export function resolveImportPath(
	fromFile: ProjectPath,
	specifier: string,
): string {
	if (!specifier.startsWith(".")) return specifier;
	return `./${posix.join(posix.dirname(fromFile), specifier)}`;
}

export function importSpecifier(
	fromFile: ProjectPath,
	importPath: string,
	keepsExtension: boolean,
): string {
	if (!importPath.startsWith("./")) return importPath;
	const relative = posix.relative(posix.dirname(fromFile), importPath);
	const specifier = relative.startsWith(".") ? relative : `./${relative}`;
	return keepsExtension ? specifier : specifier.replace(moduleExtension, "");
}

export function readMock(
	source: string,
	path: ProjectPath,
	options: CsfOptions,
): ReadResult {
	const csf = parseCsf(source, path);
	const reader = createReader(csf, path, options);
	const stories: MockStory[] = [];
	const unsupported: UnsupportedStory[] = [];
	for (const { exportName } of csf.stories) {
		const read = readStory(csf, exportName, reader);
		if ("reason" in read) unsupported.push(read);
		else stories.push(read.story);
	}
	return { file: { path, hash: hashSource(source), stories }, unsupported };
}

/**
 * Write the stories of `file` back into `source`. Code whose node the tree kept unchanged keeps its
 * text, so a save without edits returns `source` unchanged and an edited prop changes one line.
 */
export function writeMock(
	source: string,
	file: MockFile,
	options: CsfOptions,
): WriteResult {
	if (hashSource(source) !== file.hash) return { kind: "conflict" };
	const csf = parseCsf(source, file.path);
	const reader = createReader(csf, file.path, options);
	const targets = file.stories.map((story) => {
		const read = readStory(csf, story.exportName, reader);
		if ("reason" in read)
			throw new Error(`${story.exportName}: ${read.reason}`);
		return { story, current: read.story, jsx: read.jsx };
	});

	const usedBefore = usedComponentImports(csf, file.path, options);
	const code = csf.editor.code;
	const printer = createPrinter(code, reader.origins, csf.editor.indent);
	for (const { story, jsx } of targets) {
		const printed = printer.place(story.root, lineIndent(code, jsx.start));
		if (printed !== code.slice(jsx.start, jsx.end))
			csf.editor.edits.overwrite(jsx.start, jsx.end, printed);
	}

	for (const { story, current } of targets) {
		const { x, y } = story.board.position;
		if (x !== current.board.position.x || y !== current.board.position.y)
			setPosition(csf, story.exportName, story.board.position);
	}

	csf.editor.commit();
	const usedAfter = usedComponentImports(csf, file.path, options);
	for (const [local, specifier] of usedBefore) {
		if (usedAfter.has(local)) continue;
		const result = csf.removeImport([local], specifier);
		if (!result.ok) throw new Error(result.diagnostic.message);
	}
	addImports(csf, file, options);
	return { kind: "written", source: printCsf(csf).code };
}

/** Write the board position of one story, whether or not the editor can open it. */
export function writePosition(
	source: string,
	move: MoveStoryParams,
): WriteResult {
	if (hashSource(source) !== move.hash) return { kind: "conflict" };
	const csf = parseCsf(source, move.path);
	setPosition(csf, move.exportName, move.position);
	return { kind: "written", source: printCsf(csf).code };
}

function setPosition(csf: CsfFile, exportName: string, { x, y }: Position) {
	const lookup = csf.storyObject(exportName);
	const result = lookup?.ok
		? lookup.object.set(["parameters", "board", "position"], { x, y })
		: undefined;
	if (!result?.ok)
		throw new Error(`${exportName}: cannot write the board position`);
}

export type MockSourceRead =
	| { readonly kind: "supported"; readonly root: ElementNode }
	| { readonly kind: "unsupported"; readonly reason: string };

const unsupportedSource = (reason: string): MockSourceRead => ({
	kind: "unsupported",
	reason,
});

/**
 * The tree a new mock copies from a story: the story's render when all of it lies in the editable
 * subset, or the one element an args-only story renders. Code outside the subset is not copied,
 * because it can use names that the new file does not declare.
 */
export function readMockSource(
	source: string,
	path: ProjectPath,
	exportName: string,
	options: CsfOptions,
): MockSourceRead {
	const csf = parseCsf(source, path);
	const lookup = csf.storyObject(exportName);
	if (!lookup?.ok)
		return unsupportedSource(
			lookup?.diagnostic.message ?? `${path} has no story ${exportName}`,
		);
	const meta = csf
		.objects({ stories: false })
		.find((object) => object.target.kind === "meta");
	if (lookup.object.get(["render"]) === undefined)
		return meta?.get(["render"]) === undefined
			? readArgsStory(csf, path, [meta, lookup.object], options)
			: unsupportedSource(
					"the meta renders its stories with a render function",
				);
	const read = readStory(csf, exportName, createReader(csf, path, options));
	if ("reason" in read) return unsupportedSource(read.reason);
	if (read.story.readonlyStatements.length > 0)
		return unsupportedSource(
			"render runs code before it returns the JSX, such as hook calls",
		);
	if (hasOpaque(read.story.root))
		return unsupportedSource(
			"render has code outside the editable subset, such as expression props",
		);
	return { kind: "supported", root: read.story.root };
}

const hasOpaque = (node: Node): boolean =>
	node.kind === "opaque" ||
	(node.kind === "element" &&
		(Object.values(node.props).some((prop) => prop.kind === "opaque") ||
			node.children.some(hasOpaque)));

/** The element an args-only story renders, with the literal args of the meta and the story. */
function readArgsStory(
	csf: CsfFile,
	path: ProjectPath,
	objects: readonly (CsfObject | undefined)[],
	options: CsfOptions,
): MockSourceRead {
	const component = csf.componentImport;
	if (!component || component.imported !== component.local)
		return unsupportedSource("the meta has no component imported by name");
	const importPath = options.componentModule(
		resolveImportPath(path, component.source),
	);
	if (!importPath)
		return unsupportedSource(`${component.source} is not a component module`);
	const { children, ...args } = Object.fromEntries(
		objects.flatMap((object) => Object.entries(literalArgs(object))),
	);
	return {
		kind: "supported",
		root: {
			kind: "element",
			id: temporaryNodeId("args"),
			component: component.local,
			importPath,
			props: Object.fromEntries(
				Object.entries(args).map(([name, value]) => [
					name,
					{ kind: "literal", value } as const,
				]),
			),
			children:
				typeof children === "string"
					? [
							{
								kind: "text",
								id: temporaryNodeId("args:text"),
								value: children,
							},
						]
					: [],
		},
	};
}

/** Read one arg at a time, because `getValue` gives up on an object that holds any function. */
function literalArgs(object: CsfObject | undefined): Record<string, Literal> {
	const args = object?.get(["args"]);
	if (!object || args?.type !== "ObjectExpression") return {};
	return Object.fromEntries(
		args.properties.flatMap((property) => {
			if (property.type !== "Property" || property.computed) return [];
			const name =
				property.key.type === "Identifier"
					? property.key.name
					: property.key.type === "Literal"
						? String(property.key.value)
						: undefined;
			const value = name && object.getValue(["args", name]);
			return name && isLiteral(value) ? [[name, value]] : [];
		}),
	);
}

const parseCsf = (source: string, path: ProjectPath) =>
	loadCsf(source, { fileName: path, makeTitle: (title) => title }).parse();

const isLiteral = (value: unknown): value is Literal =>
	typeof value === "string" ||
	typeof value === "boolean" ||
	(typeof value === "number" && Number.isFinite(value));

const asRecord = (value: unknown): Record<string, unknown> =>
	typeof value === "object" && value !== null && !Array.isArray(value)
		? (value as Record<string, unknown>)
		: {};

type Span = { readonly start: number; readonly end: number };

type Origin =
	| {
			readonly kind: "element";
			readonly element: E.JSXElement;
			readonly props: Readonly<Record<string, PropValue>>;
			readonly childIds: readonly NodeId[];
	  }
	| {
			readonly kind: "text";
			readonly node: E.JSXText | E.JSXExpressionContainer;
			readonly value: string;
	  }
	| { readonly kind: "opaque"; readonly node: Span };

type Reader = {
	readonly readElement: (element: E.JSXElement) => Node;
	readonly origins: ReadonlyMap<NodeId, Origin>;
};

type StoryRead =
	| { readonly story: MockStory; readonly jsx: E.JSXElement }
	| UnsupportedStory;

function readStory(
	csf: CsfFile,
	exportName: string,
	reader: Reader,
): StoryRead {
	const lookup = csf.storyObject(exportName);
	const board = {
		position: readPosition(
			lookup?.ok
				? lookup.object.getValue(["parameters", "board", "position"])
				: undefined,
		),
	};
	const unsupported = (reason: string) => ({ exportName, reason, board });
	if (!lookup?.ok)
		return unsupported(lookup?.diagnostic.message ?? "story not found");
	const render = lookup.object.node?.properties.find(
		(property): property is E.ObjectProperty =>
			property.type === "Property" &&
			!property.computed &&
			property.key.type === "Identifier" &&
			property.key.name === "render",
	)?.value;
	if (
		render?.type !== "ArrowFunctionExpression" &&
		render?.type !== "FunctionExpression"
	)
		return unsupported("the story has no inline render function");
	const body = render.body;
	let jsx: E.JSXElement;
	let statements: readonly E.Node[] = [];
	if (body?.type === "BlockStatement") {
		const last = body.body.at(-1);
		if (
			last?.type !== "ReturnStatement" ||
			last.argument?.type !== "JSXElement"
		)
			return unsupported("render does not end with `return <Component />`");
		jsx = last.argument;
		statements = body.body.slice(0, -1);
	} else if (body?.type === "JSXElement") {
		jsx = body;
	} else {
		return unsupported("render does not return a JSX element");
	}
	const root = reader.readElement(jsx);
	if (root.kind !== "element")
		return unsupported("render does not return a component from the catalog");
	const code = csf.editor.code;
	return {
		jsx,
		story: {
			exportName,
			board,
			root,
			readonlyStatements: statements.map((statement) =>
				code.slice(statement.start, statement.end),
			),
		},
	};
}

function readPosition(value: unknown): Position {
	const { x, y } = asRecord(value);
	return typeof x === "number" && typeof y === "number"
		? { x, y }
		: { x: 0, y: 0 };
}

function createReader(
	csf: CsfFile,
	path: ProjectPath,
	options: CsfOptions,
): Reader {
	const code = csf.editor.code;
	const sourceOf = (span: Span) => code.slice(span.start, span.end);
	const components = new Map<string, string>();
	for (const [local, binding] of collectImportBindings(csf.program)) {
		const importPath = options.componentModule(
			resolveImportPath(path, binding.importId),
		);
		if (binding.importName === local && importPath)
			components.set(local, importPath);
	}
	const origins = new Map<NodeId, Origin>();

	const opaque = (span: Span): Node => {
		const id = offsetNodeId(span.start);
		origins.set(id, { kind: "opaque", node: span });
		return { kind: "opaque", id, source: sourceOf(span) };
	};

	const text = (
		node: E.JSXText | E.JSXExpressionContainer,
		value: string,
	): Node => {
		const id = offsetNodeId(node.start);
		origins.set(id, { kind: "text", node, value });
		return { kind: "text", id, value };
	};

	const readChild = (child: E.JSXChild): Node | undefined => {
		switch (child.type) {
			case "JSXText": {
				const value = readJsxText(child.value);
				return value === "" ? undefined : text(child, value);
			}
			case "JSXExpressionContainer":
				return child.expression.type === "Literal" &&
					typeof child.expression.value === "string"
					? text(child, child.expression.value)
					: opaque(child);
			case "JSXElement":
				return readElement(child);
			default:
				return opaque(child);
		}
	};

	const readProp = (value: E.JSXAttribute["value"]): PropValue => {
		if (value === null) return { kind: "literal", value: true };
		if (value.type === "Literal")
			return { kind: "literal", value: decodeEntities(value.value) };
		if (value.type !== "JSXExpressionContainer")
			return { kind: "opaque", source: sourceOf(value) };
		const expression = value.expression;
		if (expression.type === "Literal" && isLiteral(expression.value))
			return { kind: "literal", value: expression.value };
		if (
			expression.type === "UnaryExpression" &&
			expression.operator === "-" &&
			expression.argument.type === "Literal" &&
			typeof expression.argument.value === "number"
		)
			return { kind: "literal", value: -expression.argument.value };
		return { kind: "opaque", source: sourceOf(expression) };
	};

	const readElement = (element: E.JSXElement): Node => {
		const opening = element.openingElement;
		const importPath =
			opening.name.type === "JSXIdentifier"
				? components.get(opening.name.name)
				: undefined;
		const attributes = opening.attributes.flatMap((attribute) =>
			attribute.type === "JSXAttribute" &&
			attribute.name.type === "JSXIdentifier"
				? [{ name: attribute.name.name, value: attribute.value }]
				: [],
		);
		const names = new Set(attributes.map(({ name }) => name));
		if (
			importPath === undefined ||
			opening.name.type !== "JSXIdentifier" ||
			attributes.length !== opening.attributes.length ||
			names.size !== attributes.length
		)
			return opaque(element);
		const props = Object.fromEntries(
			attributes.map(({ name, value }) => [name, readProp(value)]),
		);
		const children = element.children.flatMap(
			(child) => readChild(child) ?? [],
		);
		const id = offsetNodeId(element.start);
		origins.set(id, {
			kind: "element",
			element,
			props,
			childIds: children.map((child) => child.id),
		});
		return {
			kind: "element",
			id,
			component: opening.name.name,
			importPath,
			props,
			children,
		};
	};

	return { readElement, origins };
}

/** The string a JSX text child renders, following the JSX rules for whitespace across lines. */
function readJsxText(raw: string): string {
	const lines = raw.split(/\r\n|\n|\r/);
	const lastContentLine = lines.findLastIndex((line) => /[^ \t]/.test(line));
	let value = "";
	lines.forEach((line, index) => {
		let trimmed = line.replace(/\t/g, " ");
		if (index > 0) trimmed = trimmed.replace(/^ +/, "");
		if (index < lines.length - 1) trimmed = trimmed.replace(/ +$/, "");
		if (trimmed === "") return;
		value += index === lastContentLine ? trimmed : `${trimmed} `;
	});
	return decodeEntities(value);
}

const namedEntities: Readonly<Record<string, string>> = {
	amp: "&",
	lt: "<",
	gt: ">",
	quot: '"',
	apos: "'",
	nbsp: " ",
};

/** Named entities outside this short list stay as written. */
const decodeEntities = (value: string) =>
	value.replace(
		/&(?:#x([0-9a-f]+)|#([0-9]+)|([a-z]+));/gi,
		(entity, hex: string, decimal: string, name: string) => {
			if (hex) return String.fromCodePoint(Number.parseInt(hex, 16));
			if (decimal) return String.fromCodePoint(Number.parseInt(decimal, 10));
			return namedEntities[name] ?? entity;
		},
	);

const printText = (value: string) =>
	/^[^\s{}<>&](?:[^{}<>&\n\r\t]*[^\s{}<>&])?$/.test(value)
		? value
		: `{${JSON.stringify(value)}}`;

function printAttribute(name: string, value: PropValue): string {
	if (value.kind === "opaque") return `${name}={${value.source}}`;
	if (value.value === true) return name;
	if (typeof value.value === "string" && !/["&\n\r]/.test(value.value))
		return `${name}="${value.value}"`;
	return `${name}={${JSON.stringify(value.value)}}`;
}

const samePropValue = (left: PropValue, right: PropValue | undefined) =>
	left.kind === "literal"
		? right?.kind === "literal" && left.value === right.value
		: right?.kind === "opaque" && left.source === right.source;

type Splice = {
	readonly start: number;
	readonly end: number;
	readonly text: string;
};

/** Splices at the same start apply the wider one first, so an insertion lands before a replacement. */
function applySplices(
	text: string,
	offset: number,
	splices: readonly Splice[],
) {
	return splices
		.toSorted((left, right) => right.start - left.start || right.end - left.end)
		.reduce(
			(result, { start, end, text: replacement }) =>
				result.slice(0, start - offset) +
				replacement +
				result.slice(end - offset),
			text,
		);
}

function createPrinter(
	code: string,
	origins: ReadonlyMap<NodeId, Origin>,
	indentUnit: string,
) {
	const sourceOf = (span: Span) => code.slice(span.start, span.end);
	const moveIndent = (text: string, from: string, to: string) =>
		from === to ? text : reindent(text, from, to);

	/** The node as code for a line indented by `indent`. */
	const place = (node: Node, indent: string): string => {
		const origin = origins.get(node.id);
		if (node.kind === "element" && origin?.kind === "element")
			return moveIndent(
				edit(node, origin),
				lineIndent(code, origin.element.start),
				indent,
			);
		if (node.kind === "opaque" && origin?.kind === "opaque")
			return moveIndent(
				sourceOf(origin.node),
				lineIndent(code, origin.node.start),
				indent,
			);
		if (node.kind === "text" && origin?.kind === "text") {
			const written = sourceOf(origin.node).trim();
			const keeps =
				origin.node.type === "JSXText"
					? readJsxText(written) === node.value
					: origin.value === node.value;
			if (keeps) return written;
		}
		return fresh(node, indent);
	};

	const fresh = (node: Node, indent: string): string => {
		if (node.kind === "text") return printText(node.value);
		if (node.kind === "opaque") return node.source;
		const attributes = Object.entries(node.props)
			.map(([name, value]) => ` ${printAttribute(name, value)}`)
			.join("");
		if (node.children.length === 0) return `<${node.component}${attributes} />`;
		return `<${node.component}${attributes}>${printChildren(node.children, indent)}</${node.component}>`;
	};

	const printChildren = (children: readonly Node[], indent: string) => {
		const [only] = children;
		if (children.length === 1 && only?.kind === "text")
			return printText(only.value);
		const childIndent = indent + indentUnit;
		const lines = children.map(
			(child) => childIndent + place(child, childIndent),
		);
		return `\n${lines.join("\n")}\n${indent}`;
	};

	/** The element's code at its original place, with the tree's edits applied. */
	const edit = (
		node: ElementNode,
		origin: Extract<Origin, { kind: "element" }>,
	): string => {
		const { element } = origin;
		const opening = element.openingElement;
		const splices: Splice[] = [];
		let previousEnd = opening.name.end;
		for (const attribute of opening.attributes as E.JSXAttribute[]) {
			const name = (attribute.name as E.JSXIdentifier).name;
			const value = node.props[name];
			if (value === undefined)
				splices.push({ start: previousEnd, end: attribute.end, text: "" });
			else if (!samePropValue(value, origin.props[name]))
				splices.push({
					start: attribute.start,
					end: attribute.end,
					text: printAttribute(name, value),
				});
			previousEnd = attribute.end;
		}
		const added = Object.entries(node.props).filter(
			([name]) => !(name in origin.props),
		);
		if (added.length > 0)
			splices.push({
				start: previousEnd,
				end: previousEnd,
				text: added
					.map(([name, value]) => ` ${printAttribute(name, value)}`)
					.join(""),
			});
		splices.push(...childSplices(node, origin));
		return applySplices(sourceOf(element), element.start, splices);
	};

	const childSplices = (
		node: ElementNode,
		origin: Extract<Origin, { kind: "element" }>,
	): Splice[] => {
		const { element } = origin;
		const opening = element.openingElement;
		const unmoved =
			origin.childIds.length === node.children.length &&
			node.children.every(
				(child, index) => child.id === origin.childIds[index],
			);
		if (unmoved) return node.children.flatMap((child) => editInPlace(child));
		if (node.children.length === 0)
			return opening.selfClosing
				? []
				: [{ start: opening.end - 1, end: element.end, text: " />" }];
		const inner = printChildren(node.children, lineIndent(code, element.start));
		const closing = `</${node.component}>`;
		if (!opening.selfClosing && element.closingElement)
			return [
				{ start: opening.end, end: element.closingElement.start, text: inner },
			];
		const slash = code.lastIndexOf("/", element.end - 1);
		const tagEnd =
			opening.start + code.slice(opening.start, slash).trimEnd().length;
		return [{ start: tagEnd, end: element.end, text: `>${inner}${closing}` }];
	};

	/** The edit of a child that stays at its place among its siblings, if it changed. */
	const editInPlace = (child: Node): Splice[] => {
		const origin = origins.get(child.id);
		if (child.kind === "element" && origin?.kind === "element") {
			const text = edit(child, origin);
			return text === sourceOf(origin.element)
				? []
				: [{ start: origin.element.start, end: origin.element.end, text }];
		}
		if (child.kind === "text" && origin?.kind === "text") {
			if (child.value === origin.value) return [];
			const written = sourceOf(origin.node);
			const layout = (whitespace: string) =>
				whitespace.includes("\n") ? whitespace : "";
			const text =
				origin.node.type === "JSXText"
					? layout(written.match(/^\s*/)?.[0] ?? "") +
						printText(child.value) +
						layout(written.match(/\s*$/)?.[0] ?? "")
					: printText(child.value);
			return [{ start: origin.node.start, end: origin.node.end, text }];
		}
		return [];
	};

	return { place };
}

/**
 * The named imports of component modules that some code in the file uses, as their specifier by
 * local name. Imports no code used before an edit are not the editor's to remove.
 */
function usedComponentImports(
	csf: CsfFile,
	path: ProjectPath,
	options: CsfOptions,
): ReadonlyMap<string, string> {
	const declared = csf.editor.scopes.program.bindings;
	return new Map(
		[...collectImportBindings(csf.program)].flatMap(([local, binding]) =>
			binding.importName === local &&
			options.componentModule(resolveImportPath(path, binding.importId)) &&
			(declared.get(local)?.references.length ?? 0) > 0
				? [[local, binding.importId] as const]
				: [],
		),
	);
}

function addImports(csf: CsfFile, file: MockFile, options: CsfOptions) {
	const bindings = collectImportBindings(csf.program);
	const declared = csf.editor.scopes.program.bindings;
	const needed = new Map<string, string>();
	for (const story of file.stories)
		for (const { component, importPath } of componentsOf(story.root))
			needed.set(component, importPath);
	const keepsExtension = csf.program.body.some(
		(statement) =>
			statement.type === "ImportDeclaration" &&
			String(statement.source.value).startsWith(".") &&
			moduleExtension.test(String(statement.source.value)),
	);
	for (const [component, importPath] of needed) {
		const binding = bindings.get(component);
		if (
			binding &&
			binding.importName === component &&
			options.componentModule(
				resolveImportPath(file.path, binding.importId),
			) === importPath
		)
			continue;
		if (declared.has(component))
			throw new Error(`${component} is already declared in ${file.path}`);
		if (options.componentModule(importPath) !== importPath)
			throw new Error(`${importPath} is not a component module`);
		const result = csf.setImport(
			[component],
			importSpecifier(file.path, importPath, keepsExtension),
		);
		if (!result.ok) throw new Error(result.diagnostic.message);
	}
}

/** The story a new mock file holds. */
export const newMockExportName = "Default";

export type NewMock = {
	readonly path: ProjectPath;
	/** Matches the protocol's `mockNamePattern`. */
	readonly name: string;
	readonly root: ElementNode;
	readonly position: Position;
	/** The module that exports the `Meta` and `StoryObj` types: the Storybook framework package. */
	readonly typesModule: string;
};

/** The code of a new mock file whose one story renders `root` at `position` on the board. */
export function createMockSource(mock: NewMock, options: CsfOptions): string {
	const indentUnit = "\t";
	const { x, y } = mock.position;
	const code = [
		`import type { Meta, StoryObj } from ${JSON.stringify(mock.typesModule)};`,
		"",
		`const meta = { title: ${JSON.stringify(`Mocks/${mock.name}`)} } satisfies Meta;`,
		"export default meta;",
		"",
		`export const ${newMockExportName}: StoryObj = {`,
		`${indentUnit}parameters: { board: { position: { x: ${x}, y: ${y} } } },`,
		`${indentUnit}render: () => (`,
		`${indentUnit.repeat(2)}${createPrinter("", new Map(), indentUnit).place(mock.root, indentUnit.repeat(2))}`,
		`${indentUnit}),`,
		"};",
		"",
	].join("\n");
	const csf = parseCsf(code, mock.path);
	addImports(
		csf,
		{
			path: mock.path,
			hash: hashSource(code),
			stories: [
				{
					exportName: newMockExportName,
					board: { position: mock.position },
					root: mock.root,
					readonlyStatements: [],
				},
			],
		},
		options,
	);
	return printCsf(csf).code;
}
