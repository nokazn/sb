import type { Config } from "tailwindcss-v3";
import resolveConfig from "tailwindcss-v3/resolveConfig.js";

import type { ClassStyles } from "../class-styles.ts";
import { type ClassDescription, createClassStyles } from "./create-class-styles.ts";
import {
  asClass,
  type Context,
  createContext,
  type CssNode,
  generateRules,
} from "./v3-internals.ts";

/** A mark that Tailwind leaves in a rule and replaces when it writes the stylesheet. */
const defaultsMark = "defaults";

const nodesOf = (context: Context, className: string): readonly CssNode[] =>
  generateRules(new Set([className]), context).map(([, node]) => node);

const isOnElement = (node: CssNode, className: string) =>
  node.type === "rule" && node.selectors.includes(asClass(className));

const isNested = (node: CssNode) =>
  node.type === "rule" || (node.type === "atrule" && node.name !== defaultsMark);

/** The class without what follows one of its slashes, for each slash, as `text-sm` of `text-sm/6`. */
const partsBeforeSlash = (className: string): readonly string[] =>
  [...className.matchAll(/\//gu)].map(({ index }) => className.slice(0, index));

const describeClass = (
  context: Context,
  listed: ReadonlySet<string>,
  className: string,
): ClassDescription | undefined => {
  const nodes = nodesOf(context, className);
  const own = nodes.filter((node) => isOnElement(node, className));
  if (own.length === 0) {
    return undefined;
  }
  const children = own.flatMap((node) => (node.type === "rule" ? node.nodes : []));
  const declarations = children.flatMap((node) => (node.type === "decl" ? [node] : []));
  // `w-1/2` is a value of its own, and is in the list. `bg-primary/50` is not.
  const hasSecondValue =
    !listed.has(className) &&
    partsBeforeSlash(className).some((part) => nodesOf(context, part).length > 0);
  return {
    properties: declarations.map(({ prop }) => prop),
    hasOtherRules: own.length < nodes.length || children.some(isNested),
    isModified: hasSecondValue || declarations.some(({ important }) => important),
    roots: [...context.candidateRuleMap.keys()].filter((root) => className.startsWith(`${root}-`)),
  };
};

/**
 * Reads the classes from Tailwind 3 itself, with the theme and plugins of the given configuration.
 * Tailwind has no public function for it, so nothing outside this file may depend on its shape.
 */
export const loadTailwindV3Styles = (config: Config): ClassStyles => {
  // `important` marks every class alike, so it would hide which ones have a `!` of their own.
  const context = createContext(resolveConfig({ ...config, important: false }));
  const classNames = context.getClassList();
  const listed = new Set(classNames);
  return createClassStyles(classNames, (className) => describeClass(context, listed, className));
};
