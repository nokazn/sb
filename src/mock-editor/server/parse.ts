import type {
	ElementNode,
	MockFile,
	MockStory,
	Node,
	NodeId,
	Position,
	PropValue,
} from "../model.ts";
import {
	type Method,
	type Methods,
	type MockSource,
	mockNamePattern,
} from "../protocol.ts";

/** A request the editor should never send: the server answers it with an error and writes nothing. */
export class InvalidRequestError extends Error {}

type Request = {
	[M in Method]: { id: string; method: M; params: Methods[M]["params"] };
}[Method];

export function parseRequest(message: unknown): Request {
	const { id, method, params } = record(message, "request");
	const requestId = string(id, "request.id");
	const parsed = json(string(params, "request.params"));
	switch (method) {
		case "catalog":
			return { id: requestId, method, params: {} };
		case "readMock":
			return {
				id: requestId,
				method,
				params: { path: string(record(parsed, "params").path, "params.path") },
			};
		case "writeMock":
			return {
				id: requestId,
				method,
				params: { file: mockFile(record(parsed, "params").file) },
			};
		case "moveStory": {
			const fields = record(parsed, "params");
			return {
				id: requestId,
				method,
				params: {
					path: string(fields.path, "params.path"),
					exportName: matching(
						identifier,
						fields.exportName,
						"params.exportName",
					),
					position: position(fields.position, "params.position"),
					hash: string(fields.hash, "params.hash"),
				},
			};
		}
		case "checkMockSource":
			return {
				id: requestId,
				method,
				params: { source: mockSource(record(parsed, "params").source) },
			};
		case "createMock": {
			const fields = record(parsed, "params");
			return {
				id: requestId,
				method,
				params: {
					name: matching(mockNamePattern, fields.name, "params.name"),
					source: mockSource(fields.source),
				},
			};
		}
		case "classCss":
			return {
				id: requestId,
				method,
				params: {
					classes: list(record(parsed, "params").classes, "params.classes").map(
						(className, index) =>
							matching(classToken, className, `params.classes[${index}]`),
					),
				},
			};
		default:
			return fail(`unknown method ${String(method)}`);
	}
}

const fail = (message: string): never => {
	throw new InvalidRequestError(message);
};

function json(text: string): unknown {
	try {
		return JSON.parse(text);
	} catch {
		return fail("params are not JSON");
	}
}

const record = (value: unknown, at: string): Record<string, unknown> =>
	typeof value === "object" && value !== null && !Array.isArray(value)
		? (value as Record<string, unknown>)
		: fail(`${at} must be an object`);

const string = (value: unknown, at: string): string =>
	typeof value === "string" ? value : fail(`${at} must be a string`);

const finiteNumber = (value: unknown, at: string): number =>
	typeof value === "number" && Number.isFinite(value)
		? value
		: fail(`${at} must be a finite number`);

const list = (value: unknown, at: string): readonly unknown[] =>
	Array.isArray(value) ? value : fail(`${at} must be an array`);

const matching = (pattern: RegExp, value: unknown, at: string): string => {
	const text = string(value, at);
	return pattern.test(text) ? text : fail(`${at} is not allowed: ${text}`);
};

const identifier = /^[A-Za-z_$][\w$]*$/;
const attributeName = /^[A-Za-z_$][\w$-]*$/;
const moduleSpecifier = /^[^\s"'`\\]+$/;
const classToken = /^\S+$/;

function mockFile(value: unknown): MockFile {
	const file = record(value, "file");
	return {
		path: string(file.path, "file.path"),
		hash: string(file.hash, "file.hash"),
		stories: list(file.stories, "file.stories").map((story, index) =>
			mockStory(story, `file.stories[${index}]`),
		),
	};
}

function position(value: unknown, at: string): Position {
	const fields = record(value, at);
	return {
		x: finiteNumber(fields.x, `${at}.x`),
		y: finiteNumber(fields.y, `${at}.y`),
	};
}

function mockSource(value: unknown): MockSource {
	const fields = record(value, "params.source");
	switch (fields.kind) {
		case "blank":
			return {
				kind: "blank",
				component: matching(
					identifier,
					fields.component,
					"params.source.component",
				),
			};
		case "story":
			return {
				kind: "story",
				path: string(fields.path, "params.source.path"),
				exportName: matching(
					identifier,
					fields.exportName,
					"params.source.exportName",
				),
				...(fields.container === undefined
					? {}
					: {
							container: matching(
								identifier,
								fields.container,
								"params.source.container",
							),
						}),
			};
		default:
			return fail("params.source.kind is unknown");
	}
}

function mockStory(value: unknown, at: string): MockStory {
	const story = record(value, at);
	const root = node(story.root, `${at}.root`);
	return {
		exportName: matching(identifier, story.exportName, `${at}.exportName`),
		board: {
			position: position(
				record(story.board, `${at}.board`).position,
				`${at}.board.position`,
			),
		},
		root:
			root.kind === "element" ? root : fail(`${at}.root must be an element`),
		readonlyStatements: list(
			story.readonlyStatements,
			`${at}.readonlyStatements`,
		).map((statement, index) =>
			string(statement, `${at}.readonlyStatements[${index}]`),
		),
	};
}

function node(value: unknown, at: string): Node {
	const fields = record(value, at);
	const id = string(fields.id, `${at}.id`) as NodeId;
	switch (fields.kind) {
		case "text":
			return { kind: "text", id, value: string(fields.value, `${at}.value`) };
		case "opaque":
			return {
				kind: "opaque",
				id,
				source: string(fields.source, `${at}.source`),
			};
		case "element":
			return element(fields, id, at);
		default:
			return fail(`${at}.kind is unknown`);
	}
}

function element(
	fields: Record<string, unknown>,
	id: NodeId,
	at: string,
): ElementNode {
	return {
		kind: "element",
		id,
		component: matching(identifier, fields.component, `${at}.component`),
		importPath: matching(
			moduleSpecifier,
			fields.importPath,
			`${at}.importPath`,
		),
		props: Object.fromEntries(
			Object.entries(record(fields.props, `${at}.props`)).map(
				([name, prop]) => [
					matching(attributeName, name, `${at}.props key`),
					propValue(prop, `${at}.props.${name}`),
				],
			),
		),
		children: list(fields.children, `${at}.children`).map((child, index) =>
			node(child, `${at}.children[${index}]`),
		),
	};
}

function propValue(value: unknown, at: string): PropValue {
	const fields = record(value, at);
	if (fields.kind === "opaque")
		return { kind: "opaque", source: string(fields.source, `${at}.source`) };
	if (fields.kind !== "literal") return fail(`${at}.kind is unknown`);
	const literal = fields.value;
	if (typeof literal === "string" || typeof literal === "boolean")
		return { kind: "literal", value: literal };
	return { kind: "literal", value: finiteNumber(literal, `${at}.value`) };
}
