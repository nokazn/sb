import { fileURLToPath } from "node:url";

import { build, createServer, type InlineConfig } from "vite";
import { expect, test } from "vitest";

import { sourceIds } from "./vite.ts";

const entry = "/examples/components/Text.tsx";

const config: InlineConfig = {
  root: fileURLToPath(new URL("../..", import.meta.url)),
  configFile: false,
  logLevel: "silent",
  plugins: [sourceIds()],
};

test("the dev server serves elements with ids", async () => {
  const server = await createServer({
    ...config,
    server: { middlewareMode: true, ws: false },
    optimizeDeps: { noDiscovery: true },
  });
  try {
    const result = await server.transformRequest(entry);
    expect(result?.code).toMatch(/"data-ve-id": "examples\/components\/Text\.tsx:\d+:[\da-f]+"/u);
  } finally {
    await server.close();
  }
});

test("a build has no ids", async () => {
  const output = await build({
    ...config,
    build: {
      write: false,
      rolldownOptions: { input: `.${entry}`, preserveEntrySignatures: "strict" },
    },
  });
  const code = JSON.stringify(output);
  expect(code).toContain("text-slate-700");
  expect(code).not.toContain("data-ve-id");
});
