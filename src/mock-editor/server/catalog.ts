import { relative, sep } from "node:path";
import type { CatalogComponent, PropSpec, PropType } from "../protocol.ts";

type Fields = Readonly<Record<string, unknown>>;

const fieldsOf = (value: unknown): Fields =>
	typeof value === "object" && value !== null && !Array.isArray(value)
		? (value as Fields)
		: {};

/**
 * Build the palette from the payloads of Storybook's `core/docgen` service, keyed by component id.
 * That service is internal to Storybook, so this is the one place that reads its shape.
 */
export function catalogFromDocgen(
	payloads: unknown,
	projectRoot: string,
	isComponentModule: (importPath: string) => boolean,
): CatalogComponent[] {
	const components = new Map<string, CatalogComponent>();
	for (const payload of Object.values(fieldsOf(payloads))) {
		const component = componentOf(fieldsOf(payload), projectRoot);
		if (
			component &&
			isComponentModule(component.importPath) &&
			!components.has(component.name)
		)
			components.set(component.name, component);
	}
	return [...components.values()].toSorted((left, right) =>
		left.name.localeCompare(right.name),
	);
}

function componentOf(
	payload: Fields,
	projectRoot: string,
): CatalogComponent | undefined {
	const { exportName, filePath } = fieldsOf(payload.reactComponentMeta);
	if (
		typeof exportName !== "string" ||
		exportName === "default" ||
		typeof filePath !== "string"
	)
		return undefined;
	return {
		name: exportName,
		importPath: `./${relative(projectRoot, filePath).split(sep).join("/")}`,
		props: Object.entries(fieldsOf(payload.argTypes)).map(([name, argType]) =>
			propSpecOf(name, fieldsOf(fieldsOf(argType).type)),
		),
	};
}

function propSpecOf(name: string, type: Fields): PropSpec {
	return { name, required: type.required === true, type: propTypeOf(type) };
}

function propTypeOf(type: Fields): PropType {
	switch (type.name) {
		case "string":
		case "number":
		case "boolean":
			return { kind: type.name };
		case "enum": {
			const values = type.value;
			if (
				Array.isArray(values) &&
				values.every((value) => typeof value === "string")
			)
				return { kind: "enum", values };
			break;
		}
		case "other":
			if (/^(React\.)?(ReactNode|ReactElement)$/.test(String(type.value)))
				return { kind: "node" };
			break;
	}
	return {
		kind: "unsupported",
		summary: String(type.raw ?? type.value ?? type.name ?? "unknown"),
	};
}
