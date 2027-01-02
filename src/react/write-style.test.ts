import { readFile } from "node:fs/promises";

import { describe, expect, test } from "vitest";

import type { TokenNames } from "../core/style.ts";
import { type StyleEdit, writeStyle } from "./write-style.ts";

const tokens: TokenNames = {
  color: new Set(["primary", "danger", "surface"]),
  spacing: new Set(["2", "3", "4", "6"]),
  radius: new Set(["card", "md"]),
  fontSize: new Set(["sm", "lg"]),
};

const padding6 = { property: "padding", token: "6" } as const;

/** Edits the first `tag` of the source. */
const edit = (source: string, change: Omit<StyleEdit, "offset">, tag = "<p") =>
  writeStyle(
    { path: "src/Example.tsx", source },
    { ...change, offset: source.indexOf(tag) },
    tokens,
  );

/** A component whose `<p>` has the given attributes. */
const component = (attributes: string, before = "") =>
  `${before}const A = ({ on, className, ...props }) => <p${attributes}>日本語</p>;\n`;

describe("plain strings", () => {
  test.each([
    [
      "a class of the property is replaced in its place",
      ` className="a  p-4 b"`,
      ` className="a  p-6 b"`,
    ],
    ["an arbitrary value is replaced", ` className="p-[13px]"`, ` className="p-6"`],
    [
      "a class is added when none sets the property",
      ` className="a px-2 "`,
      ` className="a px-2 p-6 "`,
    ],
    ["an empty string is filled", ` className=""`, ` className="p-6"`],
    [
      "repeated classes of the property become one",
      ` className="p-2 a p-4 b"`,
      ` className="p-6 a b"`,
    ],
    ["variants are left alone", ` className="hover:p-2 p-4"`, ` className="hover:p-2 p-6"`],
    ["strings in braces work", ` className={'p-4'}`, ` className={'p-6'}`],
    ["template strings without values work", " className={`p-4`}", " className={`p-6`}"],
    ["a missing className is added", ` id="x"`, ` id="x" className="p-6"`],
  ])("%s", (_name, before, after) => {
    expect(edit(component(before), padding6)).toEqual({
      kind: "written",
      source: component(after),
    });
  });
});

describe("cn() and the like", () => {
  test.each([
    [
      "the argument that sets the property is edited",
      ` className={cn("a", on && "p-4", className)}`,
      ` className={cn("a", on && "p-6", className)}`,
    ],
    [
      "a new class goes to the first string that always applies",
      ` className={cn(on && "a", ["b"], "c")}`,
      ` className={cn(on && "a", ["b p-6"], "c")}`,
    ],
    [
      "the keys of an object are classes",
      ` className={clsx("a", { "p-4": on })}`,
      ` className={clsx("a", { "p-6": on })}`,
    ],
  ])("%s", (_name, before, after) => {
    expect(edit(component(before), padding6)).toEqual({
      kind: "written",
      source: component(after),
    });
  });

  test("the lists to choose from come back with their conditions, and choosing one settles it", () => {
    const source = component(` className={on ? "p-2" : "p-4"}`);
    const result = edit(source, padding6);
    expect(result).toMatchObject({
      kind: "ambiguous",
      lists: [{ conditions: ["on"] }, { conditions: ["!(on)"] }],
    });
    const list = source.indexOf("p-4");
    expect(edit(source, { ...padding6, list })).toEqual({
      kind: "written",
      source: component(` className={on ? "p-2" : "p-6"}`),
    });
  });
});

/** A component styled by a `cva()` with the given base and danger classes. */
const cvaComponent = (base: string, danger = "bg-danger") =>
  component(
    " className={cn(variants({ variant }), className)}",
    `import { cva } from "class-variance-authority";\nexport const variants = cva("${base}", { variants: { variant: { primary: ["bg-primary"], danger: "${danger}" } }, compoundVariants: [{ variant: "danger", class: "p-4" }] });\n`,
  );

describe("cva()", () => {
  test("the base is edited", () => {
    expect(edit(cvaComponent("rounded-md px-3"), { property: "radius", token: "card" })).toEqual({
      kind: "written",
      source: cvaComponent("rounded-card px-3"),
    });
  });

  test("a property that the variants set needs a choice", () => {
    const source = cvaComponent("px-3");
    const change = { property: "background", token: "surface" } as const;
    expect(edit(source, change)).toMatchObject({
      kind: "ambiguous",
      lists: [{ conditions: ["variant: primary"] }, { conditions: ["variant: danger"] }],
    });
    expect(edit(source, { ...change, list: source.indexOf("bg-danger") })).toEqual({
      kind: "written",
      source: cvaComponent("px-3", "bg-surface"),
    });
  });

  test("compound variants are read", () => {
    const result = edit(cvaComponent("p-2"), padding6);
    expect(result).toMatchObject({
      lists: [{ conditions: [] }, { conditions: [`variant: "danger"`] }],
    });
  });
});

test("a sample component with Windows line endings changes in one class only", async () => {
  const text = await readFile("examples/components/Button.tsx", "utf8");
  const source = text.replaceAll("\n", "\r\n");
  expect(edit(source, { property: "paddingX", token: "6" }, "<button")).toEqual({
    kind: "written",
    source: source.replace("px-3", "px-6"),
  });
});

test.each([
  ["computed-class-name", component(" className={className}")],
  ["computed-class-name", component(' className={other("p-4")}')],
  ["computed-class-name", component(' className={cn(on && "a")}')],
  ["class-name-from-spread", component(" {...props}")],
  ["syntax-error", "const A = () => <p>;"],
  ["no-element", "const A = () => <b />;"],
])("%s is reported for %s", (reason, source) => {
  expect(edit(source, padding6)).toEqual({ kind: "unsupported", reason });
});

test("a token outside the theme is refused", () => {
  const source = component("");
  expect(edit(source, { property: "padding", token: "999" })).toEqual({
    kind: "unsupported",
    reason: "unknown-token",
  });
});
