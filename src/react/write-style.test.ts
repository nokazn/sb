import { readFile } from "node:fs/promises";

import { describe, expect, test } from "vitest";

import { testStyles } from "../core/style/tailwind/test-styles.ts";
import { type StyleEdit, styleWriteKind, unsupportedReason, writeStyle } from "./write-style.ts";

const padding6 = { property: "padding", className: "p-6" } as const;
const paddingX6 = { property: "padding-inline", className: "px-6" } as const;

const paddings = { padding: padding6, "padding-inline": paddingX6 };

const written = (source: string) => ({ kind: styleWriteKind.written, source });

/** A component whose `<p>` has the given attributes. */
const component = (attributes: string, before = "") =>
  `${before}const A = ({ on, className, ...props }) => <p${attributes}>日本語</p>;\n`;

/** A component styled by a `cva()` with the given base and danger classes. */
const cvaComponent = (base: string, danger = "bg-danger") =>
  component(
    " className={cn(variants({ variant }), className)}",
    `import { cva } from "class-variance-authority";\nexport const variants = cva("${base}", { variants: { variant: { primary: ["bg-primary"], danger: "${danger}" } }, compoundVariants: [{ variant: "danger", class: "p-4" }] });\n`,
  );

describe.each(testStyles)("with Tailwind $version", ({ styles }) => {
  /** Edits the first `tag` of the source. */
  const edit = (source: string, change: Omit<StyleEdit, "offset">, tag = "<p") =>
    writeStyle(
      { path: "src/Example.tsx", source },
      { ...change, offset: source.indexOf(tag) },
      styles,
    );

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
      ["a value that is no token of the theme is replaced", ` className="p-5"`, ` className="p-6"`],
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
      expect(edit(component(before), padding6)).toEqual(written(component(after)));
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
      expect(edit(component(before), padding6)).toEqual(written(component(after)));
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
          kind: styleWriteKind.ambiguous,
          lists: [{ conditions: [condition] }, { conditions: [] }],
        });
        expect(edit(source, { ...padding6, list: source.indexOf("p-4") })).toEqual(
          written(source.replace("p-4", "p-6")),
        );
      },
    );

    test("a narrow class goes right after the broader one", () => {
      const source = component(` className={cn("a", "p-4 b", className)}`);
      expect(edit(source, paddingX6)).toEqual(
        written(component(` className={cn("a", "p-4 px-6 b", className)}`)),
      );
    });

    test.each([
      ["px-2 p-4", "p-4 px-6"],
      ["a px-2 p-4 px-3 b", "a p-4 px-6 b"],
      ["px-2 px-3 p-4", "p-4 px-6"],
      ["p-4 pl-2", "p-4 px-6 pl-2"],
      ["px-2 p-5", "p-5 px-6"],
      ["p-4 px-2 b", "p-4 px-6 b"],
    ])("a narrow class in %j does not stay before a broader one", (before, after) => {
      expect(edit(component(` className={cn("${before}")}`), paddingX6)).toEqual(
        written(component(` className={cn("${after}")}`)),
      );
    });

    test.each([`cn("px-2", "p-4")`, `cn("px-2", "p-5")`, `cn("a", \`p-4 \${on}\`)`])(
      "a narrow class is not written where a broader one follows it in %s",
      (value) => {
        expect(edit(component(` className={${value}}`), paddingX6)).toEqual({
          kind: styleWriteKind.unsupported,
          reason: unsupportedReason.coveredClass,
        });
      },
    );

    test.each([`"px-3 py-2 p-4"`, `"px-3 py-2", "p-4"`, `"p-4 px-3", on && "py-2"`])(
      "a broad class is written in cn(%s), where the narrow ones do not hide it",
      (value) => {
        const source = component(` className={cn(${value})}`);
        expect(edit(source, padding6)).toEqual(written(source.replace("p-4", "p-6")));
      },
    );

    test("a narrow class is not written under a broader one with !", () => {
      expect(edit(component(` className={cn("a", "!p-2")}`), paddingX6)).toEqual({
        kind: styleWriteKind.unsupported,
        reason: unsupportedReason.modifiedClass,
      });
    });

    test("a narrow class goes after the parts that cannot be read", () => {
      const source = component(` className={cn("a", shared, "b")}`);
      expect(edit(source, paddingX6)).toEqual(
        written(component(` className={cn("a", shared, "px-6 b")}`)),
      );
    });

    test("a template string with values takes no class, and the next string does", () => {
      const source = component(` className={cn(\`b \${on}\`, 'a')}`);
      expect(edit(source, padding6)).toEqual(
        written(component(` className={cn(\`b \${on}\`, 'p-6 a')}`)),
      );
    });

    test("an object key without quotes gets them when its class changes", () => {
      const source = component(` className={clsx("a", { rounded: on })}`);
      const change = {
        property: "border-radius",
        className: "rounded-card",
        offset: source.indexOf("<p"),
        list: source.indexOf("rounded"),
      } as const;
      expect(writeStyle({ path: "src/Example.tsx", source }, change, styles)).toEqual(
        written(component(` className={clsx("a", { "rounded-card": on })}`)),
      );
    });

    test("a class added to an object key without quotes gets them too", () => {
      const source = component(` className={clsx({ flex: on })}`);
      expect(edit(source, { ...padding6, list: source.indexOf("flex") })).toEqual(
        written(component(` className={clsx({ "p-6 flex": on })}`)),
      );
    });

    test("the lists to choose from come back with their conditions, and choosing one settles it", () => {
      const source = component(` className={on ? "p-2" : "p-4"}`);
      const result = edit(source, padding6);
      expect(result).toMatchObject({
        kind: styleWriteKind.ambiguous,
        lists: [{ conditions: ["on"] }, { conditions: ["!(on)"] }],
      });
      const list = source.indexOf("p-4");
      expect(edit(source, { ...padding6, list })).toEqual(
        written(component(` className={on ? "p-2" : "p-6"}`)),
      );
    });
  });

  describe("cva()", () => {
    test("the base is edited", () => {
      expect(
        edit(cvaComponent("rounded-md px-3"), {
          property: "border-radius",
          className: "rounded-card",
        }),
      ).toEqual(written(cvaComponent("rounded-card px-3")));
    });

    test("a property that the variants set needs a choice", () => {
      const source = cvaComponent("px-3");
      const change = { property: "background-color", className: "bg-surface" } as const;
      expect(edit(source, change)).toMatchObject({
        kind: styleWriteKind.ambiguous,
        lists: [
          { conditions: ["variant: primary"] },
          { conditions: ["variant: danger"] },
          { conditions: [] },
        ],
      });
      expect(edit(source, { ...change, list: source.indexOf("bg-danger") })).toEqual(
        written(cvaComponent("px-3", "bg-surface")),
      );
    });

    test("a cva() called in both branches is listed once", () => {
      const source = component(
        ` className={on ? variants({ size: "a" }) : variants({ size: "b" })}`,
        `import { cva } from "class-variance-authority";\nconst variants = cva("p-4");\n`,
      );
      expect(edit(source, padding6)).toEqual({
        kind: styleWriteKind.ambiguous,
        lists: [expect.objectContaining({ start: source.indexOf("p-4") })],
      });
    });

    test("variants with TypeScript around them are read", () => {
      const source = component(
        " className={variants({ size })}",
        `import { cva } from "class-variance-authority";\nconst variants = cva("a", { variants: { size: { s: "p-2", m: "p-4" } } } as const);\n`,
      );
      expect(edit(source, padding6)).toMatchObject({
        kind: styleWriteKind.ambiguous,
        lists: [{ conditions: ["size: s"] }, { conditions: ["size: m"] }, { conditions: [] }],
      });
    });

    test("classes passed in the call are read", () => {
      const source = component(
        ` className={variants({ className: "p-4" })}`,
        `import { cva } from "class-variance-authority";\nconst variants = cva("a");\n`,
      );
      expect(edit(source, padding6)).toEqual(written(source.replace("p-4", "p-6")));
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
    expect(edit(source, paddingX6, "<button")).toEqual(written(source.replace("px-3", "px-6")));
  });

  test.each([
    [unsupportedReason.computedClassName, component(" className={className}")],
    [unsupportedReason.computedClassName, component(' className={other("p-4")}')],
    [unsupportedReason.computedClassName, component(' className={cn(on && "a")}')],
    [unsupportedReason.computedClassName, component(` className={cn('a', \`p-4 \${on}\`)}`)],
    [unsupportedReason.computedClassName, component(` className={cn('a', \`b \${on} p-4\`)}`)],
    [unsupportedReason.computedClassName, component(` className={cn('a', \`p-\${on}\`)}`)],
    [unsupportedReason.computedClassName, component(` className={cn('a', \`p-[\${on}px]\`)}`)],
    [unsupportedReason.coveredClass, component(' className="px-3 py-2"')],
    [unsupportedReason.coveredClass, component(' className={cn("p-4 px-3", "py-5")}')],
    [unsupportedReason.modifiedClass, component(' className="!p-5"')],
    [unsupportedReason.modifiedClass, component(' className="a !p-2"')],
    [unsupportedReason.modifiedClass, component(' className={cn("a", "!p-2")}')],
    [unsupportedReason.classNameFromSpread, component(" {...props}")],
    [unsupportedReason.syntaxError, "const A = () => <p>;"],
    [unsupportedReason.noElement, "const A = () => <b />;"],
  ])("%s is reported for %s", (reason, source) => {
    expect(edit(source, padding6)).toEqual({ kind: styleWriteKind.unsupported, reason });
  });

  test.each([
    ["padding", `"a", on && "px-3 py-2"`],
    ["padding", `"py-2", on ? "px-3 py-1" : "a"`],
    ["padding-inline", `"px-2", on ? "p-4" : "p-3"`],
  ] as const)("%s in cn(%s) is asked about, and the answer is written", (property, value) => {
    const source = component(` className={cn(${value})}`);
    const list = source.indexOf('"') + 1;
    const change = paddings[property];
    expect(edit(source, change)).toMatchObject({
      kind: styleWriteKind.ambiguous,
      lists: [{ start: list, conditions: [] }],
    });
    expect(edit(source, { ...change, list })).toMatchObject({ kind: styleWriteKind.written });
  });

  test("a choice that a later class always overrides is refused", () => {
    const source = component(` className={cn(on && "p-2", "p-4")}`);
    expect(edit(source, { ...padding6, list: source.indexOf("p-2") })).toEqual({
      kind: styleWriteKind.unsupported,
      reason: unsupportedReason.coveredClass,
    });
  });

  test.each([
    ["padding", "py-2 pr-8 pl-2"],
    ["padding", "px-2 pt-1 pb-3"],
    ["padding-inline", "ps-2 pe-4"],
  ] as const)("%s is refused where single sides set all of it in %j", (property, classes) => {
    expect(edit(component(` className="${classes}"`), paddings[property])).toEqual({
      kind: styleWriteKind.unsupported,
      reason: unsupportedReason.coveredClass,
    });
  });

  test("strings inside a template string are read, and only the whole string takes the class", () => {
    const source = component(` className={cn("a", \`b \${on ? "p-2" : "p-4"}\`)}`);
    expect(edit(source, padding6)).toMatchObject({
      kind: styleWriteKind.ambiguous,
      lists: [
        { conditions: ["on"], partial: true },
        { conditions: ["!(on)"], partial: true },
        { conditions: [] },
      ],
    });
  });

  test("a shorthand key is read", () => {
    const source = component(` className={clsx("a", { rounded })}`);
    const change = {
      property: "border-radius",
      className: "rounded-card",
      offset: source.indexOf("<p"),
    } as const;
    expect(writeStyle({ path: "src/Example.tsx", source }, change, styles)).toMatchObject({
      kind: styleWriteKind.ambiguous,
      lists: [{ conditions: ["rounded"], partial: true }, { conditions: [] }],
    });
  });

  test.each(["p-[13px]", "p-none", "[1px] hidden p-[2px]", "px-6", "sr-only", "bg-primary/50"])(
    "%s is refused, because it is not a class of the theme for the property",
    (className) => {
      expect(edit(component(""), { property: "padding", className })).toEqual({
        kind: styleWriteKind.unsupported,
        reason: unsupportedReason.unknownClass,
      });
    },
  );

  test("a template string is read in a JavaScript file too", () => {
    const source = component(` className={cn("a", \`b \${on} p-4\`)}`);
    const change = { ...padding6, offset: source.indexOf("<p") };
    expect(writeStyle({ path: "src/Example.jsx", source }, change, styles)).toEqual({
      kind: styleWriteKind.unsupported,
      reason: unsupportedReason.computedClassName,
    });
  });

  test("an opacity from a value counts as a class of the property", () => {
    const source = component(` className={cn("a", \`bg-primary/\${on}\`)}`);
    const change = { property: "background-color", className: "bg-surface" } as const;
    expect(edit(source, change)).toEqual({
      kind: styleWriteKind.unsupported,
      reason: unsupportedReason.computedClassName,
    });
  });

  test.each([
    ["gap", "gap-4", "gap-x-2 gap-y-2"],
    ["border-radius", "rounded-card", "rounded-t-md rounded-b-md"],
    ["border-color", "border-border", "border-x-danger border-y-danger"],
  ] as const)(
    "%s is refused where narrower classes set all of it",
    (property, className, classes) => {
      expect(edit(component(` className="${classes}"`), { property, className })).toEqual({
        kind: styleWriteKind.unsupported,
        reason: unsupportedReason.coveredClass,
      });
    },
  );

  test("a color with an opacity is not replaced by a plain class", () => {
    const source = component(' className="bg-primary/50"');
    expect(edit(source, { property: "background-color", className: "bg-surface" })).toEqual({
      kind: styleWriteKind.unsupported,
      reason: unsupportedReason.modifiedClass,
    });
  });
});
