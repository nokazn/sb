import path from "node:path";

import { normalizePath, type Plugin } from "vite";

import { addSourceIds } from "./add-source-ids.ts";

const devCommand = "serve";
const testMode = "test";

/**
 * Ties the elements on the page to the project's JSX while the dev server runs. Builds are left
 * alone, and so are Vitest runs, where the ids would change snapshots on every edit. Put it before
 * other plugins: the ids point into the source as it is on disk.
 */
export const sourceIds = (): Plugin => {
  let root = "";
  return {
    name: "visual-editor:source-ids",
    apply: (_config, { command, mode }) => command === devCommand && mode !== testMode,
    enforce: "pre",
    configResolved: (config) => {
      ({ root } = config);
    },
    transform: {
      filter: { id: { include: /\.[jt]sx$/u, exclude: /\/node_modules\// } },
      handler: (source, id) => {
        const sourcePath = normalizePath(path.relative(root, id));
        return sourcePath.startsWith("../") ? undefined : addSourceIds(sourcePath, source);
      },
    },
  };
};
