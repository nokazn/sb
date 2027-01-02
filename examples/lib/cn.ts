import { extendTailwindMerge } from "tailwind-merge";

/**
 * Joins classes, skipping the ones that are off, and keeps the last of the ones that conflict.
 * `tailwind-merge` cannot see `styles.css`, so list the `--radius-*` names added to `@theme` here.
 */
export const cn = extendTailwindMerge({
  extend: { theme: { radius: ["card"] } },
});
