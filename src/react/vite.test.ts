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

const serve = async (mode: string) => {
  const server = await createServer({
    ...config,
    mode,
    server: { middlewareMode: true, ws: false },
    optimizeDeps: { noDiscovery: true },
  });
  try {
    return (await server.transformRequest(entry))?.code;
  } finally {
    await server.close();
  }
};

test("the dev server serves elements with ids", async () => {
  expect(await serve("development")).toMatch(
    /"data-ve-id": "examples\/components\/Text\.tsx:\d+:[\da-f]+"/u,
  );
});

test("a Vitest run has no ids", async () => {
  const code = await serve("test");
  expect(code).toContain("text-slate-700");
  expect(code).not.toContain("data-ve-id");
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
