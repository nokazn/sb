import { expect, type Page, test } from "@playwright/test";

const openStory = async (page: Page, id: string) => {
  await page.goto(`/iframe.html?id=${id}&viewMode=story`);
  return page.locator("#storybook-root");
};

test("a plain className renders", async ({ page }) => {
  const root = await openStory(page, "examples-text--default");
  await expect(root.getByText("Hello")).toHaveCSS("font-size", "14px");
});

test("a theme token reaches a cva variant", async ({ page }) => {
  const root = await openStory(page, "examples-button--danger");
  await expect(root.getByRole("button", { name: "Delete" })).toHaveCSS(
    "background-color",
    "rgb(220, 38, 38)",
  );
});

test("components from several files render in one story", async ({ page }) => {
  const root = await openStory(page, "examples-card--with-content");
  await expect(root.getByRole("heading", { name: "Plan" })).toBeVisible();
  await expect(root.getByText("Renews every month.")).toBeVisible();
  await expect(root.getByRole("button", { name: "Change plan" })).toHaveCSS(
    "background-color",
    "rgb(37, 99, 235)",
  );
  await expect(root.locator("section")).toHaveCSS("border-radius", "8px");
});
