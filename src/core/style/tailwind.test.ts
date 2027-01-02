import { readFile } from "node:fs/promises";
import path from "node:path";

import { expect, test } from "vitest";

import { loadTailwindStyles } from "./tailwind.ts";

const base = path.resolve("examples");
const styles = await loadTailwindStyles(await readFile("examples/styles.css", "utf8"), base);

test.each([
  ["bg-primary", "background-color"],
  ["bg-[#fff]", "background-color"],
  ["bg-[red]", "background-color"],
  ["bg-(--x)", "background-color"],
  ["bg-transparent", "background-color"],
  ["text-danger", "color"],
  ["text-[color:var(--x)]", "color"],
  ["border-border", "border-color"],
  ["text-sm", "font-size"],
  ["text-[13px]", "font-size"],
  ["text-[x-large]", "font-size"],
  ["p-4", "padding"],
  ["p-px", "padding"],
  ["p-999", "padding"],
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

test.each(["!p-2", "p-2!", "bg-primary/50", "text-sm/6"])("%s says more than a value", (name) => {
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

test.each(["hover:bg-primary", "-p-2", "prose"])("%s has no effect in every state", (className) => {
  expect(styles.effectOf(className)).toBeUndefined();
});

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

test("a utility of the project with styles for other states is not a plain value", async () => {
  const project = await loadTailwindStyles(
    `@import "tailwindcss" source(none);
    @utility link { color: blue; &:hover { color: red; } }
    @utility panel { padding: 1rem; --panel-gap: 1rem; }
    @utility roomy { padding: 3rem; }`,
    base,
  );
  expect(project.effectOf("link")?.property).toBeUndefined();
  expect(project.effectOf("panel")?.property).toBeUndefined();
  expect(project.effectOf("roomy")?.property).toBe("padding");
  expect(project.classesOf("color")).not.toContain("link");
});
