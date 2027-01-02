import { createRequire } from "node:module";

export type Context = {
  /** The rules that Tailwind makes classes from, by what the classes start with. */
  readonly candidateRuleMap: ReadonlyMap<string, unknown>;
  readonly getClassList: () => readonly string[];
};

export type CssNode =
  | {
      readonly type: "rule";
      readonly selectors: readonly string[];
      readonly nodes: readonly CssNode[];
    }
  | { readonly type: "decl"; readonly prop: string; readonly important?: boolean }
  | { readonly type: "atrule"; readonly name: string }
  | { readonly type: "comment" };

type SetupContextUtils = { readonly createContext: (resolvedConfig: object) => Context };

type GenerateRules = {
  readonly generateRules: (
    classNames: ReadonlySet<string>,
    context: Context,
  ) => readonly (readonly [sort: unknown, node: CssNode])[];
};

type NameClass = { readonly asClass: (className: string) => string };

// Node and Vite disagree on the default export of these modules when they are imported.
const load = createRequire(import.meta.url);

/** The parts of Tailwind 3 that have no types of their own, as far as `v3.ts` uses them. */
export const { createContext }: SetupContextUtils = load(
  "tailwindcss-v3/lib/lib/setupContextUtils.js",
);
export const { generateRules }: GenerateRules = load("tailwindcss-v3/lib/lib/generateRules.js");
export const { asClass }: NameClass = load("tailwindcss-v3/lib/util/nameClass.js");
