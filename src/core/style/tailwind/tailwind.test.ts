import path from "node:path";

import type { PluginAPI } from "tailwindcss-v3/types/config";
import { describe, expect, test } from "vitest";

import { testStyles } from "./test-styles.ts";
import { loadTailwindV3Styles } from "./v3.ts";
import { loadTailwindV4Styles } from "./v4.ts";

describe.each(testStyles)("Tailwind $version", ({ styles }) => {
  test.each([
    ["bg-primary", "background-color"],
    ["bg-[#fff]", "background-color"],
    ["bg-[red]", "background-color"],
    ["bg-[var(--x)]", "background-color"],
    ["bg-transparent", "background-color"],
    ["text-danger", "color"],
    ["text-[color:var(--x)]", "color"],
    ["border-border", "border-color"],
    ["text-sm", "font-size"],
    ["text-[13px]", "font-size"],
    ["text-[x-large]", "font-size"],
    ["p-4", "padding"],
    ["p-px", "padding"],
    ["[padding:3px]", "padding"],
    ["px-4", "padding-inline"],
    ["py-4", "padding-block"],
    ["gap-2", "gap"],
    ["rounded", "border-radius"],
    ["rounded-card", "border-radius"],
    ["rounded-full", "border-radius"],
  ])("%s sets %s", (className, property) => {
    expect(styles.effectOf(className)).toMatchObject({ property, isModified: false });
  });

  test.each(["!p-2", "bg-primary/50", "text-sm/6"])("%s says more than a value", (name) => {
    expect(styles.effectOf(name)).toMatchObject({ isModified: true });
  });

  test.each([
    "bg-cover",
    "bg-[url(a.png)]",
    "text-center",
    "border-2",
    "gap-x-2",
    "rounded-t-card",
    "placeholder-primary",
    "sr-only",
  ])("%s is not for a property the editor changes", (className) => {
    expect(styles.effectOf(className)?.property).toBeUndefined();
  });

  test.each(["hover:bg-primary", "-p-2", "prose"])(
    "%s has no effect in every state",
    (className) => {
      expect(styles.effectOf(className)).toBeUndefined();
    },
  );

  test("the classes of a property come from the theme", () => {
    const radii = styles.classesOf("border-radius");
    expect(radii).toContain("rounded-card");
    expect(radii).not.toContain("rounded-t-card");
    expect(styles.classesOf("background-color")).toContain("bg-primary");
    expect(styles.classesOf("padding")).not.toContain("sr-only");
  });

  test.each(["p-", "p-[", "p-("])("%s can start a class of the padding", (text) => {
    expect(styles.canStartClassOf("padding", text)).toBe(true);
    expect(styles.canStartClassOf("padding-inline", text)).toBe(false);
  });

  test("a fraction is a value, and a color with an opacity is not", () => {
    expect(styles.effectOf("w-1/2")).toMatchObject({ isModified: false });
    expect(styles.effectOf("p-[calc(1px/2)]")).toMatchObject({ isModified: false });
    expect(styles.effectOf("bg-primary/[calc(1/2)]")).toMatchObject({ isModified: true });
  });
});

describe("what only Tailwind 4 has", () => {
  const styles = testStyles.find(({ version }) => version.endsWith("4"))?.styles;

  test.each([
    ["bg-(--x)", "background-color"],
    ["p-999", "padding"],
  ])("%s sets %s", (className, property) => {
    expect(styles?.effectOf(className)).toMatchObject({ property, isModified: false });
  });

  test("a `!` can be at the end", () => {
    expect(styles?.effectOf("p-2!")).toMatchObject({ isModified: true });
  });
});

test("a prefix and `important` in the configuration of Tailwind 3 are respected", () => {
  const prefixed = loadTailwindV3Styles({ content: [], prefix: "tw-", important: true });
  expect(prefixed.effectOf("tw-p-4")).toMatchObject({ property: "padding", isModified: false });
  expect(prefixed.effectOf("!tw-p-4")).toMatchObject({ isModified: true });
  expect(prefixed.effectOf("p-4")).toBeUndefined();
  expect(prefixed.canStartClassOf("padding", "tw-p-")).toBe(true);
});

test("a prefix in the stylesheet of Tailwind 4 is respected", async () => {
  const prefixed = await loadTailwindV4Styles(
    `@import "tailwindcss" source(none) prefix(tw);`,
    path.resolve("examples"),
  );
  expect(prefixed.effectOf("tw:p-4")).toMatchObject({ property: "padding", isModified: false });
  expect(prefixed.effectOf("p-4")).toBeUndefined();
  expect(prefixed.classesOf("padding")).toContain("tw:p-4");
  expect(prefixed.canStartClassOf("padding", "tw:p-")).toBe(true);
});

test("a plugin of Tailwind 3 can give several classes the same rule", () => {
  const grouped = loadTailwindV3Styles({
    content: [],
    plugins: [
      (api: PluginAPI) => {
        api.addUtilities({ ".snug, .tight": { padding: "1px" } });
      },
    ],
  });
  expect(grouped.effectOf("snug")?.property).toBe("padding");
  expect(grouped.effectOf("tight")?.property).toBe("padding");
});

describe.each([
  {
    version: "v3",
    project: loadTailwindV3Styles({
      content: [],
      plugins: [
        (api: PluginAPI) => {
          api.addUtilities({
            ".link": { color: "blue", "&:hover": { color: "red" } },
            ".panel": { padding: "1rem", "--panel-gap": "1rem" },
            ".roomy": { padding: "3rem" },
          });
        },
      ],
    }),
  },
  {
    version: "v4",
    project: await loadTailwindV4Styles(
      `@import "tailwindcss" source(none);
      @utility link { color: blue; &:hover { color: red; } }
      @utility panel { padding: 1rem; --panel-gap: 1rem; }
      @utility roomy { padding: 3rem; }`,
      path.resolve("examples"),
    ),
  },
])("utilities of a project in Tailwind $version", ({ project }) => {
  test("one with styles for other states is not a plain value", () => {
    expect(project.effectOf("link")?.property).toBeUndefined();
    expect(project.effectOf("panel")?.property).toBeUndefined();
    expect(project.effectOf("roomy")?.property).toBe("padding");
    expect(project.classesOf("color")).not.toContain("link");
  });
});
