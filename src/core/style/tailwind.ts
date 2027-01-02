import { readFile } from "node:fs/promises";
import path from "node:path";

import { __unstable__loadDesignSystem as loadDesignSystem } from "@tailwindcss/node";

import type { ClassEffect, ClassStyles } from "./class-styles.ts";
import { styleProperties, type StyleProperty } from "./style-property.ts";

type DesignSystem = Awaited<ReturnType<typeof loadDesignSystem>>;
type Candidate = ReturnType<DesignSystem["parseCandidate"]>[number];
type AstNode = ReturnType<DesignSystem["compileAstNodes"]>[number]["node"];

const nodeKind = {
  rule: "rule",
  declaration: "declaration",
} as const satisfies Partial<Record<AstNode["kind"], AstNode["kind"]>>;

/** Properties that Tailwind sets along with another one, as `text-sm` sets a line height. */
const companions: Partial<Record<StyleProperty, readonly string[]>> = {
  "font-size": ["line-height", "letter-spacing", "font-weight"],
};

/** The properties set on the element itself, without Tailwind's own variables. */
const declaredProperties = (node: AstNode): readonly string[] =>
  node.kind === nodeKind.rule
    ? node.nodes.flatMap((child) =>
        child.kind === nodeKind.declaration && !child.property.startsWith("--")
          ? [child.property]
          : [],
      )
    : [];

const propertyFor = (declared: ReadonlySet<string>): StyleProperty | undefined =>
  styleProperties.find(
    (property) =>
      declared.has(property) &&
      [...declared].every((name) => name === property || companions[property]?.includes(name)),
  );

const hasModifier = (candidate: Candidate) =>
  candidate.important || ("modifier" in candidate && candidate.modifier !== null);

const readEffect = (design: DesignSystem, className: string): ClassEffect | undefined => {
  for (const candidate of design.parseCandidate(className)) {
    const [compiled] = design.compileAstNodes(candidate);
    if (compiled) {
      const properties = new Set(declaredProperties(compiled.node));
      return candidate.variants.length > 0
        ? undefined
        : { properties, property: propertyFor(properties), isModified: hasModifier(candidate) };
    }
  }
  return undefined;
};

const groupByProperty = (design: DesignSystem): ReadonlyMap<StyleProperty, ReadonlySet<string>> => {
  const classes = design
    .getClassList()
    .map(([name]) => ({ name, property: readEffect(design, name)?.property }));
  return new Map(
    styleProperties.map((property) => [
      property,
      new Set(classes.flatMap((entry) => (entry.property === property ? [entry.name] : []))),
    ]),
  );
};

const createTailwindStyles = (design: DesignSystem): ClassStyles => {
  const classes = groupByProperty(design);
  return {
    classesOf: (property) => classes.get(property) ?? new Set(),
    effectOf: (className) => readEffect(design, className),
  };
};

/**
 * Reads the classes from Tailwind 4 itself, with the theme of the given stylesheet. Tailwind marks
 * the function for it as unstable, so nothing outside this file may depend on its shape.
 */
export const loadTailwindStyles = async (stylesheet: string): Promise<ClassStyles> => {
  const css = await readFile(stylesheet, "utf8");
  return createTailwindStyles(
    await loadDesignSystem(css, { base: path.dirname(path.resolve(stylesheet)) }),
  );
};
