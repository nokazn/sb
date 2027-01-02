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
      ` className="p-6 a px-2 "`,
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
    [
      "a class is added next to a line continuation",
      ` className={"a \\\n"}`,
      ` className={"p-6 a \\\n"}`,
    ],
    [
      "a repeated class goes together with the line continuation before it",
      ` className={"p-2 \\\n p-4"}`,
      ` className={"p-6"}`,
    ],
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
      ` className={cn("a", "p-4", on && "b", className)}`,
      ` className={cn("a", "p-6", on && "b", className)}`,
    ],
    [
      "a new class goes to the first string that always applies",
      ` className={cn(on && "a", ["b"], "c")}`,
      ` className={cn(on && "a", ["p-6 b"], "c")}`,
    ],
    [
      "TypeScript around a string is skipped",
      ` className={cn("a", "p-4" as const)}`,
      ` className={cn("a", "p-6" as const)}`,
    ],
  ])("%s", (_name, before, after) => {
    expect(edit(component(before), padding6)).toEqual({
      kind: "written",
      source: component(after),
    });
  });

  test.each([
    ["a condition", `cn("a", on && "p-4")`, "on"],
    ["an object key", `cn("a", { "p-4": on })`, "on"],
    ["a fallback", `cn("a", className || "p-4")`, "!(className)"],
  ])(
    "a class that %s turns on needs a choice between it and the rest",
    (_name, value, condition) => {
      const source = component(` className={${value}}`);
      expect(edit(source, padding6)).toMatchObject({
        kind: "ambiguous",
        lists: [{ conditions: [condition] }, { conditions: [] }],
      });
      expect(edit(source, { ...padding6, list: source.indexOf("p-4") })).toEqual({
        kind: "written",
        source: source.replace("p-4", "p-6"),
      });
    },
  );

  test("a narrow class goes last, where no broader one follows it", () => {
    const source = component(` className={cn("a", "p-4 b", className)}`);
    expect(edit(source, { property: "paddingX", token: "6" })).toEqual({
      kind: "written",
      source: component(` className={cn("a", "p-4 b px-6", className)}`),
    });
  });

  test.each([
    ["px-2 p-4", "p-4 px-6"],
    ["a px-2 p-4 px-3 b", "a p-4 b px-6"],
    ["px-2 p-5", "p-5 px-6"],
    ["p-4 px-2 b", "p-4 px-6 b"],
  ])("a narrow class in %j does not stay before a broader one", (before, after) => {
    expect(
      edit(component(` className={cn("${before}")}`), { property: "paddingX", token: "6" }),
    ).toEqual({ kind: "written", source: component(` className={cn("${after}")}`) });
  });

  test.each([`cn("px-2", "p-4")`, `cn("px-2", "p-5")`, `cn("a", \`p-4 \${on}\`)`])(
    "a narrow class is not written where a broader one follows it in %s",
    (value) => {
      expect(
        edit(component(` className={${value}}`), { property: "paddingX", token: "6" }),
      ).toEqual({ kind: "unsupported", reason: "covered-class" });
    },
  );

  test.each([`"px-3 py-2 p-4"`, `"px-3 py-2", "p-4"`, `"p-4 px-3", on && "py-2"`])(
    "a broad class is written in cn(%s), where the narrow ones do not hide it",
    (value) => {
      const source = component(` className={cn(${value})}`);
      expect(edit(source, padding6)).toEqual({
        kind: "written",
        source: source.replace("p-4", "p-6"),
      });
    },
  );

  test("a narrow class is not written under a broader one with !", () => {
    expect(
      edit(component(` className={cn("a", "!p-2")}`), { property: "paddingX", token: "6" }),
    ).toEqual({ kind: "unsupported", reason: "modified-class" });
  });

  test("a template string with values takes no class, and the next string does", () => {
    const source = component(` className={cn(\`b \${on}\`, 'a')}`);
    expect(edit(source, padding6)).toEqual({
      kind: "written",
      source: component(` className={cn(\`b \${on}\`, 'p-6 a')}`),
    });
  });

  test("an object key without quotes gets them when its class changes", () => {
    const source = component(` className={clsx("a", { rounded: on })}`);
    const radius = new Set(["DEFAULT", "card"]);
    const change = {
      property: "radius",
      token: "card",
      offset: source.indexOf("<p"),
      list: source.indexOf("rounded"),
    } as const;
    expect(writeStyle({ path: "src/Example.tsx", source }, change, { ...tokens, radius })).toEqual({
      kind: "written",
      source: component(` className={clsx("a", { "rounded-card": on })}`),
    });
  });

  test("a class added to an object key without quotes gets them too", () => {
    const source = component(` className={clsx({ flex: on })}`);
    expect(edit(source, { ...padding6, list: source.indexOf("flex") })).toEqual({
      kind: "written",
      source: component(` className={clsx({ "p-6 flex": on })}`),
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
      lists: [
        { conditions: ["variant: primary"] },
        { conditions: ["variant: danger"] },
        { conditions: [] },
      ],
    });
    expect(edit(source, { ...change, list: source.indexOf("bg-danger") })).toEqual({
      kind: "written",
      source: cvaComponent("px-3", "bg-surface"),
    });
  });

  test("a cva() called in both branches is listed once", () => {
    const source = component(
      ` className={on ? variants({ size: "a" }) : variants({ size: "b" })}`,
      `import { cva } from "class-variance-authority";\nconst variants = cva("p-4");\n`,
    );
    expect(edit(source, padding6)).toEqual({
      kind: "ambiguous",
      lists: [expect.objectContaining({ start: source.indexOf("p-4") })],
    });
  });

  test("variants with TypeScript around them are read", () => {
    const source = component(
      " className={variants({ size })}",
      `import { cva } from "class-variance-authority";\nconst variants = cva("a", { variants: { size: { s: "p-2", m: "p-4" } } } as const);\n`,
    );
    expect(edit(source, padding6)).toMatchObject({
      kind: "ambiguous",
      lists: [{ conditions: ["size: s"] }, { conditions: ["size: m"] }, { conditions: [] }],
    });
  });

  test("classes passed in the call are read", () => {
    const source = component(
      ` className={variants({ className: "p-4" })}`,
      `import { cva } from "class-variance-authority";\nconst variants = cva("a");\n`,
    );
    expect(edit(source, padding6)).toEqual({
      kind: "written",
      source: source.replace("p-4", "p-6"),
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
  ["computed-class-name", component(` className={cn('a', \`p-4 \${on}\`)}`)],
  ["computed-class-name", component(` className={cn('a', \`b \${on} p-4\`)}`)],
  ["computed-class-name", component(` className={cn('a', \`p-\${on}\`)}`)],
  ["unlisted-class", component(' className="p-5"')],
  ["covered-class", component(' className="px-3 py-2"')],
  ["covered-class", component(' className={cn("p-4 px-3", "py-5")}')],
  ["modified-class", component(' className="!p-5"')],
  ["modified-class", component(' className="a !p-2"')],
  ["modified-class", component(' className={cn("a", "p-2!")}')],
  ["class-name-from-spread", component(" {...props}")],
  ["syntax-error", "const A = () => <p>;"],
  ["no-element", "const A = () => <b />;"],
])("%s is reported for %s", (reason, source) => {
  expect(edit(source, padding6)).toEqual({ kind: "unsupported", reason });
});

test.each([
  ["padding", `"a", on && "px-3 py-2"`],
  ["padding", `"py-2", on ? "px-3 py-1" : "a"`],
  ["paddingX", `"px-2", on ? "p-4" : "p-3"`],
] as const)("%s in cn(%s) is asked about, and the answer is written", (property, value) => {
  const source = component(` className={cn(${value})}`);
  const list = source.indexOf('"') + 1;
  const change = { property, token: "6" } as const;
  expect(edit(source, change)).toMatchObject({
    kind: "ambiguous",
    lists: [{ start: list, conditions: [] }],
  });
  expect(edit(source, { ...change, list })).toMatchObject({ kind: "written" });
});

test("a choice that a later class always overrides is refused", () => {
  const source = component(` className={cn(on && "p-2", "p-4")}`);
  expect(edit(source, { ...padding6, list: source.indexOf("p-2") })).toEqual({
    kind: "unsupported",
    reason: "covered-class",
  });
});

test.each([
  ["padding", "py-2 pr-8 pl-2"],
  ["padding", "px-2 pt-1 pb-3"],
  ["paddingX", "ps-2 pe-4"],
] as const)("%s is refused where single sides set all of it in %j", (property, classes) => {
  expect(edit(component(` className="${classes}"`), { property, token: "6" })).toEqual({
    kind: "unsupported",
    reason: "covered-class",
  });
});

test("strings inside a template string are read, and only the whole string takes the class", () => {
  const source = component(` className={cn("a", \`b \${on ? "p-2" : "p-4"}\`)}`);
  expect(edit(source, padding6)).toMatchObject({
    kind: "ambiguous",
    lists: [
      { conditions: ["on"], partial: true },
      { conditions: ["!(on)"], partial: true },
      { conditions: [] },
    ],
  });
});

test("a shorthand key is read", () => {
  const source = component(` className={clsx("a", { rounded })}`);
  const radius = new Set(["DEFAULT", "card"]);
  const change = { property: "radius", token: "card", offset: source.indexOf("<p") } as const;
  expect(
    writeStyle({ path: "src/Example.tsx", source }, change, { ...tokens, radius }),
  ).toMatchObject({
    kind: "ambiguous",
    lists: [{ conditions: ["rounded"], partial: true }, { conditions: [] }],
  });
});

test.each(["999", "[13px]", "[1px] hidden p-[2px]"])(
  "the token %s outside the theme is refused",
  (token) => {
    expect(edit(component(""), { property: "padding", token })).toEqual({
      kind: "unsupported",
      reason: "unknown-token",
    });
  },
);

test("a template string is read in a JavaScript file too", () => {
  const source = component(` className={cn("a", \`b \${on} p-4\`)}`);
  const change = { ...padding6, offset: source.indexOf("<p") };
  expect(writeStyle({ path: "src/Example.jsx", source }, change, tokens)).toEqual({
    kind: "unsupported",
    reason: "computed-class-name",
  });
});

test("a color with an opacity is not replaced by a plain token", () => {
  const source = component(' className="bg-primary/50"');
  expect(edit(source, { property: "background", token: "surface" })).toEqual({
    kind: "unsupported",
    reason: "modified-class",
  });
});
