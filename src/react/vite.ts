import path from "node:path";

import { normalizePath, type Plugin } from "vite";

import { addSourceIds } from "./add-source-ids.ts";

/**
 * Ties the elements on the page to the project's JSX while the dev server runs. Builds are left
 * alone. Put it before other plugins: the ids point into the source as it is on disk.
 */
export const sourceIds = (): Plugin => {
  let root = "";
  return {
    name: "visual-editor:source-ids",
    apply: "serve",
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
