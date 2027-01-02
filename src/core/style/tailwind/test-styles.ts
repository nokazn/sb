import { readFile } from "node:fs/promises";
import path from "node:path";

import { loadTailwindV3Styles } from "./v3.ts";
import { loadTailwindV4Styles } from "./v4.ts";

/** The theme of the examples in each version of Tailwind, for tests that hold for all of them. */
export const testStyles = [
  {
    version: "v3",
    styles: loadTailwindV3Styles({
      content: [],
      theme: {
        extend: {
          colors: {
            primary: "#2563eb",
            danger: "#dc2626",
            surface: "#f8fafc",
            border: "#cbd5e1",
          },
          borderRadius: { card: "0.5rem" },
        },
      },
    }),
  },
  {
    version: "v4",
    styles: await loadTailwindV4Styles(
      await readFile("examples/styles.css", "utf8"),
      path.resolve("examples"),
    ),
  },
];
