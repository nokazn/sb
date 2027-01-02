import { expect, test } from "vitest";

import { classNameOf, stylePropertyOf, type TokenNames } from "./style.ts";

const tokens: TokenNames = {
  color: new Set(["primary", "red-500"]),
  spacing: new Set(["2", "1.5", "px"]),
  radius: new Set(["DEFAULT", "card"]),
  fontSize: new Set(["sm"]),
};

test.each([
  ["bg-primary", "background"],
  ["text-red-500", "textColor"],
  ["text-sm", "fontSize"],
  ["p-1.5", "padding"],
  ["px-px", "paddingX"],
  ["rounded", "radius"],
  ["rounded-card", "radius"],
  ["p-[13px]", "padding"],
  ["text-[#123456]", "textColor"],
  ["text-[color:var(--x)]", "textColor"],
  ["text-[13px]", "fontSize"],
  ["bg-[oklch(50%_0.1_20)]", "background"],
  ["bg-[red]", "background"],
  ["bg-[var(--x)]", "background"],
  ["bg-(--x)", "background"],
  ["text-(color:--x)", "textColor"],
  ["text-(length:--x)", "fontSize"],
  ["p-(--x)", "padding"],
  ["bg-transparent", "background"],
  ["rounded-full", "radius"],
])("%s sets %s", (className, property) => {
  expect(stylePropertyOf(className, tokens)).toBe(property);
});

test.each([
  "hover:bg-primary",
  "!p-2",
  "p-2!",
  "-p-2",
  "bg-cover",
  "bg-[center]",
  "bg-[url(a.png)]",
  "bg-(image:--x)",
  "text-center",
  "border",
  "border-2",
  "gap-x-2",
  "rounded-t-card",
  "bg-primary/50",
  "p-999",
  "prose",
])("%s is not a value the editor changes", (className) => {
  expect(stylePropertyOf(className, tokens)).toBeUndefined();
});

test("a written class reads back as the same property", () => {
  expect(stylePropertyOf(classNameOf("fontSize", "sm"), tokens)).toBe("fontSize");
  expect(classNameOf("radius", "DEFAULT")).toBe("rounded");
});
