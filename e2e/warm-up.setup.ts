import { expect, test as setup } from "@playwright/test";

const coldStartTimeout = 60_000;

/** With an empty cache, Vite bundles the dependencies on the first story, which can outlast a test's own timeouts. */
setup("the first story renders", async ({ page }) => {
  setup.setTimeout(coldStartTimeout);
  await page.goto("/iframe.html?id=examples-text--default&viewMode=story");
  await expect(page.locator("#storybook-root").getByText("Hello")).toBeVisible({
    timeout: coldStartTimeout,
  });
});
