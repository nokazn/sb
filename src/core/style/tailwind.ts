import { __unstable__loadDesignSystem as loadDesignSystem } from "@tailwindcss/node";

import type { ClassEffect, ClassStyles } from "./class-styles.ts";
import { styleProperties, type StyleProperty } from "./style-property.ts";

type DesignSystem = Awaited<ReturnType<typeof loadDesignSystem>>;
type Candidate = ReturnType<DesignSystem["parseCandidate"]>[number];
type AstNode = ReturnType<DesignSystem["compileAstNodes"]>[number]["node"];

const candidateKind = { functional: "functional" } as const satisfies Partial<
  Record<Candidate["kind"], Candidate["kind"]>
>;

const nodeKind = {
  rule: "rule",
  "at-rule": "at-rule",
  declaration: "declaration",
} as const satisfies Partial<Record<AstNode["kind"], AstNode["kind"]>>;

/** Properties that Tailwind sets along with another one, as `text-sm` sets a line height. */
const companions: Partial<Record<StyleProperty, readonly string[]>> = {
  "font-size": ["line-height", "letter-spacing", "font-weight"],
};

const childrenOf = (node: AstNode): readonly AstNode[] =>
  node.kind === nodeKind.rule ? node.nodes : [];

/** The properties set on the element itself, without the variables that Tailwind works with. */
const declaredProperties = (node: AstNode): readonly string[] =>
  childrenOf(node).flatMap((child) =>
    child.kind === nodeKind.declaration && !child.property.startsWith("--tw-")
      ? [child.property]
      : [],
  );

/** Whether the class also has styles for some states or other elements, as an `@utility` may. */
const hasNestedRules = (node: AstNode) =>
  childrenOf(node).some(({ kind }) => kind === nodeKind.rule || kind === nodeKind["at-rule"]);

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
        : {
            properties,
            property: hasNestedRules(compiled.node) ? undefined : propertyFor(properties),
            isModified: hasModifier(candidate),
          };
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

/** What the classes start with before their value, as `p` in `p-4`. */
const rootsOf = (design: DesignSystem, classes: ReadonlySet<string>): ReadonlySet<string> =>
  new Set(
    [...classes].flatMap((name) =>
      design
        .parseCandidate(name)
        .flatMap((candidate) =>
          candidate.kind === candidateKind.functional &&
          design.compileAstNodes(candidate).length > 0
            ? [candidate.root]
            : [],
        ),
    ),
  );

const createTailwindStyles = (design: DesignSystem): ClassStyles => {
  const classes = groupByProperty(design);
  const classesOf = (property: StyleProperty) => classes.get(property) ?? new Set();
  const roots = new Map(
    styleProperties.map((property) => [property, rootsOf(design, classesOf(property))]),
  );
  return {
    classesOf,
    canStartClassOf: (property, text) =>
      [...(roots.get(property) ?? [])].some((root) => text.startsWith(`${root}-`)),
    effectOf: (className) => readEffect(design, className),
  };
};

/**
 * Reads the classes from Tailwind 4 itself, with the theme of the given stylesheet. Tailwind marks
 * the function for it as unstable, so nothing outside this file may depend on its shape.
 *
 * @param css The stylesheet that imports Tailwind.
 * @param base The absolute path of the folder that the stylesheet's imports are relative to.
 */
export const loadTailwindStyles = async (css: string, base: string): Promise<ClassStyles> =>
  createTailwindStyles(await loadDesignSystem(css, { base }));
