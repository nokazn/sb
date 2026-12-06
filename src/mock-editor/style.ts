/**
 * The Tailwind classes of a `className` as the editor edits them. One registry of style properties
 * drives both reading classes and writing them, so a class the editor writes reads back as the
 * value it was written from.
 */

export type TokenKind = "color" | "spacing" | "radius" | "fontSize";

/** A value of the project's Tailwind theme, such as the color `primary`. */
export type Token = {
	/** The class after its root: `red-500` in `bg-red-500`. `DEFAULT` is the bare root, as in `rounded`. */
	readonly name: string;
	/** The CSS value Tailwind writes for it, to draw a swatch with. */
	readonly value: string;
};

export type Tokens = { readonly [Kind in TokenKind]: readonly Token[] };

export type StyleValue =
	| { readonly kind: "token"; readonly name: string }
	/** An arbitrary value, as the CSS value: `#123456` for `bg-[#123456]`. */
	| { readonly kind: "raw"; readonly value: string };

type DataType = "color" | "length";

const dataTypes: { readonly [Kind in TokenKind]: DataType } = {
	color: "color",
	spacing: "length",
	radius: "length",
	fontSize: "length",
};

type StylePropertySpec = {
	readonly label: string;
	readonly root: string;
	readonly kind: TokenKind;
	/** The CSS property the property's classes set in Tailwind 4. */
	readonly cssProperty: string;
	/**
	 * The root also names other utilities, so Tailwind tells them apart by the type of an arbitrary
	 * value: such a value must read as the kind's type, or carry a type hint as in `text-[color:…]`.
	 */
	readonly sharedRoot: boolean;
};

export const styleProperties = {
	background: {
		label: "Background",
		root: "bg",
		kind: "color",
		cssProperty: "background-color",
		sharedRoot: true,
	},
	textColor: {
		label: "Text color",
		root: "text",
		kind: "color",
		cssProperty: "color",
		sharedRoot: true,
	},
	borderColor: {
		label: "Border color",
		root: "border",
		kind: "color",
		cssProperty: "border-color",
		sharedRoot: true,
	},
	padding: {
		label: "Padding",
		root: "p",
		kind: "spacing",
		cssProperty: "padding",
		sharedRoot: false,
	},
	paddingX: {
		label: "Padding X",
		root: "px",
		kind: "spacing",
		cssProperty: "padding-inline",
		sharedRoot: false,
	},
	paddingY: {
		label: "Padding Y",
		root: "py",
		kind: "spacing",
		cssProperty: "padding-block",
		sharedRoot: false,
	},
	gap: {
		label: "Gap",
		root: "gap",
		kind: "spacing",
		cssProperty: "gap",
		sharedRoot: false,
	},
	radius: {
		label: "Radius",
		root: "rounded",
		kind: "radius",
		cssProperty: "border-radius",
		sharedRoot: false,
	},
	fontSize: {
		label: "Font size",
		root: "text",
		kind: "fontSize",
		cssProperty: "font-size",
		sharedRoot: true,
	},
} as const satisfies Record<string, StylePropertySpec>;

export type StyleProperty = keyof typeof styleProperties;

/** The registry's properties in the order a class is matched against them. */
export const stylePropertyNames = Object.keys(
	styleProperties,
) as readonly StyleProperty[];

export type ClassSlot =
	| {
			readonly kind: "style";
			readonly property: StyleProperty;
			readonly value: StyleValue;
			readonly className: string;
	  }
	/** A class the editor does not edit, such as `hover:bg-red-500` or `shadow`. */
	| { readonly kind: "other"; readonly className: string };

/** The classes of a `className` in their order, those the editor edits read as style values. */
export type ParsedClassName = readonly ClassSlot[];

const colorPattern =
	/^(#[0-9a-f]{3,8}|(rgba?|hsla?|hwb|lab|lch|oklab|oklch|color|color-mix|light-dark)\(.*\)|transparent|currentcolor)$/i;
const lengthPattern =
	/^(0|-?(\d+\.?\d*|\.\d+)(px|r?em|%|r?lh|ch|ex|cap|ic|[sld]?v[hwbi]|v(min|max)|cq[hwbi]|cq(min|max)|pt|pc|in|cm|mm|q)|(calc|clamp|min|max)\(.*\))$/i;
const typeHintPattern = /^([a-z-]+):(.*)$/s;

const inferredType = (value: string): DataType | undefined =>
	colorPattern.test(value)
		? "color"
		: lengthPattern.test(value)
			? "length"
			: undefined;

/** Tailwind writes a space in an arbitrary value as `_`, and an `_` as `\_`. */
const decodeArbitrary = (text: string) =>
	text.replace(/\\_|_/g, (match) => (match === "_" ? " " : "_"));

const encodeArbitrary = (value: string) =>
	value.replace(/[_ ]/g, (match) => (match === " " ? "_" : "\\_"));

/** Whether the class applies only under a variant, such as `hover:` or `[&>*]:`. */
function hasVariant(className: string): boolean {
	let depth = 0;
	for (const character of className) {
		if (character === "[") depth += 1;
		else if (character === "]") depth -= 1;
		else if (character === ":" && depth === 0) return true;
	}
	return false;
}

type TokenNames = { readonly [Kind in TokenKind]: ReadonlySet<string> };

/** The value `rest`, the class after `root-`, stands for under `property`, if any. */
function styleValueOf(
	property: StyleProperty,
	rest: string,
	names: TokenNames,
): StyleValue | undefined {
	const { kind, sharedRoot } = styleProperties[property];
	const arbitrary = /^\[(.*)\]$/s.exec(rest)?.[1];
	if (arbitrary === undefined)
		return names[kind].has(rest) ? { kind: "token", name: rest } : undefined;
	if (!sharedRoot) return { kind: "raw", value: decodeArbitrary(arbitrary) };
	const hinted = typeHintPattern.exec(arbitrary);
	const value = decodeArbitrary(hinted ? (hinted[2] ?? "") : arbitrary);
	const type = hinted ? hinted[1] : inferredType(value);
	return type === dataTypes[kind] ? { kind: "raw", value } : undefined;
}

function readClass(className: string, names: TokenNames): ClassSlot {
	const other = { kind: "other", className } as const;
	if (
		hasVariant(className) ||
		className.startsWith("!") ||
		className.endsWith("!")
	)
		return other;
	for (const property of stylePropertyNames) {
		const { root, kind } = styleProperties[property];
		const value =
			className === root
				? names[kind].has("DEFAULT")
					? ({ kind: "token", name: "DEFAULT" } as const)
					: undefined
				: className.startsWith(`${root}-`)
					? styleValueOf(property, className.slice(root.length + 1), names)
					: undefined;
		if (value) return { kind: "style", property, value, className };
	}
	return other;
}

export function parseClassName(
	className: string,
	tokens: Tokens,
): ParsedClassName {
	const names: TokenNames = {
		color: new Set(tokens.color.map(({ name }) => name)),
		spacing: new Set(tokens.spacing.map(({ name }) => name)),
		radius: new Set(tokens.radius.map(({ name }) => name)),
		fontSize: new Set(tokens.fontSize.map(({ name }) => name)),
	};
	return className
		.split(/\s+/)
		.filter((part) => part !== "")
		.map((part) => readClass(part, names));
}

export const printClassName = (parsed: ParsedClassName): string =>
	parsed.map((slot) => slot.className).join(" ");

/** The class that gives `property` the value `value`. */
function classOf(property: StyleProperty, value: StyleValue): string {
	const { root, kind, sharedRoot } = styleProperties[property];
	if (value.kind === "token")
		return value.name === "DEFAULT" ? root : `${root}-${value.name}`;
	const type = dataTypes[kind];
	const hint =
		sharedRoot && inferredType(value.value) !== type ? `${type}:` : "";
	return `${root}-[${hint}${encodeArbitrary(value.value)}]`;
}

/** The value of each property, from the first class that sets it. */
export function styleOf(
	parsed: ParsedClassName,
): Partial<Record<StyleProperty, StyleValue>> {
	const style: Partial<Record<StyleProperty, StyleValue>> = {};
	for (const slot of parsed)
		if (slot.kind === "style" && style[slot.property] === undefined)
			style[slot.property] = slot.value;
	return style;
}

/**
 * Give `property` the value `value`, or no value when it is undefined. The new class takes the
 * place of the first class that set the property, or goes last; other classes setting the property
 * are dropped, and every other class keeps its place.
 */
export function withStyle(
	parsed: ParsedClassName,
	property: StyleProperty,
	value: StyleValue | undefined,
): ParsedClassName {
	const sets = (slot: ClassSlot) =>
		slot.kind === "style" && slot.property === property;
	const replacement: ClassSlot[] =
		value === undefined
			? []
			: [
					{
						kind: "style",
						property,
						value,
						className: classOf(property, value),
					},
				];
	const first = parsed.findIndex(sets);
	return first === -1
		? [...parsed, ...replacement]
		: parsed.flatMap((slot, index) =>
				index === first ? replacement : sets(slot) ? [] : [slot],
			);
}
