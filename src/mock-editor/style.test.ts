import { describe, expect, it } from "vitest";
import {
	parseClassName,
	printClassName,
	type StyleProperty,
	type StyleValue,
	styleOf,
	stylePropertyNames,
	type Tokens,
	withStyle,
} from "./style.ts";

const tokens: Tokens = {
	color: [
		{ name: "primary", value: "#2563eb" },
		{ name: "red-500", value: "oklch(63.7% 0.237 25.331)" },
		{ name: "white", value: "#fff" },
	],
	spacing: [
		{ name: "2", value: "0.5rem" },
		{ name: "4", value: "1rem" },
		{ name: "6", value: "1.5rem" },
		{ name: "px", value: "1px" },
	],
	radius: [
		{ name: "DEFAULT", value: "0.25rem" },
		{ name: "lg", value: "0.5rem" },
	],
	fontSize: [
		{ name: "sm", value: "0.875rem" },
		{ name: "xl", value: "1.25rem" },
	],
};

const parse = (className: string) => parseClassName(className, tokens);

const edit = (
	className: string,
	property: StyleProperty,
	value: StyleValue | undefined,
) => printClassName(withStyle(parse(className), property, value));

const token = (name: string): StyleValue => ({ kind: "token", name });
const raw = (value: string): StyleValue => ({ kind: "raw", value });

describe("reading and writing a className", () => {
	it("gives back the same classes in the same order when nothing is edited", () => {
		const className =
			"flex  hover:bg-red-500 bg-primary p-4\ttext-xl text-[#123456] rounded md:p-2 custom";
		expect(printClassName(parse(className))).toBe(
			"flex hover:bg-red-500 bg-primary p-4 text-xl text-[#123456] rounded md:p-2 custom",
		);
	});

	it("reads the style the editor can edit, and leaves the rest alone", () => {
		expect(
			styleOf(
				parse(
					"shadow hover:bg-white bg-primary px-2 py-px gap-6 border-red-500 rounded-lg text-white text-sm",
				),
			),
		).toEqual({
			background: token("primary"),
			paddingX: token("2"),
			paddingY: token("px"),
			gap: token("6"),
			borderColor: token("red-500"),
			radius: token("lg"),
			textColor: token("white"),
			fontSize: token("sm"),
		});
	});

	it("puts a picked token where the property's class was, keeping variants and unknown classes in order", () => {
		expect(
			edit(
				"shadow hover:bg-red-500 bg-white p-2 ring-1",
				"background",
				token("primary"),
			),
		).toBe("shadow hover:bg-red-500 bg-primary p-2 ring-1");
		expect(
			edit(
				"shadow hover:bg-red-500 bg-white p-2 ring-1",
				"padding",
				token("6"),
			),
		).toBe("shadow hover:bg-red-500 bg-white p-6 ring-1");
	});

	it("adds a property the className did not set at the end", () => {
		expect(edit("font-bold md:p-2", "padding", token("4"))).toBe(
			"font-bold md:p-2 p-4",
		);
		expect(edit("", "radius", token("DEFAULT"))).toBe("rounded");
	});

	it("drops every class of a property that loses its value, and duplicates when it gets one", () => {
		expect(edit("p-2 flex p-4", "padding", undefined)).toBe("flex");
		expect(styleOf(parse("p-2 flex p-4")).padding).toEqual(token("2"));
		expect(edit("p-2 flex p-4", "padding", token("6"))).toBe("p-6 flex");
	});

	it("writes a value outside the tokens as an arbitrary value, and reads it back", () => {
		expect(edit("font-bold", "background", raw("#123456"))).toBe(
			"font-bold bg-[#123456]",
		);
		expect(edit("", "background", raw("rgb(1 2 3)"))).toBe("bg-[rgb(1_2_3)]");
		expect(edit("", "padding", raw("calc(1rem + 2px)"))).toBe(
			"p-[calc(1rem_+_2px)]",
		);
		expect(styleOf(parse("bg-[rgb(1_2_3)] p-[a\\_b]"))).toEqual({
			background: raw("rgb(1 2 3)"),
			padding: raw("a_b"),
		});
	});

	it("tells a text color from a font size by the token, the value or the type hint", () => {
		expect(styleOf(parse("text-primary text-xl"))).toEqual({
			textColor: token("primary"),
			fontSize: token("xl"),
		});
		expect(styleOf(parse("text-[#123] text-[14px]"))).toEqual({
			textColor: raw("#123"),
			fontSize: raw("14px"),
		});
		expect(
			styleOf(parse("text-[color:var(--ink)] text-[length:var(--size)]")),
		).toEqual({ textColor: raw("var(--ink)"), fontSize: raw("var(--size)") });
		expect(edit("", "textColor", raw("var(--ink)"))).toBe(
			"text-[color:var(--ink)]",
		);
		expect(edit("", "fontSize", raw("var(--size)"))).toBe(
			"text-[length:var(--size)]",
		);
	});

	it("does not edit classes that set another property under a shared root, a modifier or a variant", () => {
		const className =
			"bg-red-500/50 bg-cover bg-[url(a.png)] border-2 border-[3px] rounded-t-lg text-center !p-4 p-4! [&>*]:p-4 dark:text-white text-unknown";
		expect(styleOf(parse(className))).toEqual({});
		expect(edit(className, "padding", token("2"))).toBe(`${className} p-2`);
	});

	it("reads back every value it writes as the same value", () => {
		const values: Record<StyleProperty, readonly StyleValue[]> = {
			background: [token("primary"), raw("#abc"), raw("var(--x)")],
			textColor: [token("red-500"), raw("oklch(50% 0.1 20)"), raw("red")],
			borderColor: [token("white"), raw("transparent"), raw("2px")],
			padding: [token("px"), raw("3px"), raw("var(--gutter) ")],
			paddingX: [token("2"), raw("1em")],
			paddingY: [token("4"), raw("0")],
			gap: [token("6"), raw("calc(100% - 2px)")],
			radius: [token("DEFAULT"), token("lg"), raw("50%")],
			fontSize: [token("sm"), raw("1.5rem"), raw("larger")],
		};
		for (const property of stylePropertyNames)
			for (const value of values[property])
				expect(
					styleOf(parse(edit("flex", property, value)))[property],
					`${property} ${JSON.stringify(value)}`,
				).toEqual(value);
	});
});
