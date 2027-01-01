import { type ClassValue, clsx } from "clsx";
import { extendTailwindMerge } from "tailwind-merge";

/** `tailwind-merge` cannot see `styles.css`, so list the `--radius-*` names added to `@theme` here. */
const twMerge = extendTailwindMerge({
  extend: { theme: { radius: ["card"] } },
});

export const cn = (...classes: ClassValue[]): string => twMerge(clsx(classes));
