import { readFile } from "node:fs/promises";

import { expect, test } from "@playwright/test";

import { hashSource } from "../src/core/hash-source.ts";
import { parseSourceId, sourceIdAttribute } from "../src/core/source-id.ts";

test("an element on the page leads to its opening tag in the file", async ({ page }) => {
  await page.goto("/iframe.html?id=examples-card--with-content&viewMode=story");
  const root = page.locator("#storybook-root");
  const expected = [
    { element: root.getByRole("heading", { name: "Plan" }), file: "Card.tsx", tag: "<h3" },
    {
      element: root.getByRole("button", { name: "Change plan" }),
      file: "Button.tsx",
      tag: "<button",
    },
  ];
  for (const { element, file, tag } of expected) {
    const location = parseSourceId((await element.getAttribute(sourceIdAttribute)) ?? "");
    const source = await readFile(`examples/components/${file}`, "utf8");
    expect(location).toMatchObject({
      path: `examples/components/${file}`,
      hash: hashSource(source),
    });
    expect(source.slice(location?.offset).startsWith(tag)).toBe(true);
  }
});
