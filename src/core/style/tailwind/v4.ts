import { __unstable__loadDesignSystem as loadDesignSystem } from "@tailwindcss/node";

import type { ClassStyles } from "../class-styles.ts";
import { type ClassDescription, createClassStyles } from "./create-class-styles.ts";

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

const childrenOf = (node: AstNode): readonly AstNode[] =>
  node.kind === nodeKind.rule ? node.nodes : [];

const declaredProperties = (node: AstNode): readonly string[] =>
  childrenOf(node).flatMap((child) =>
    child.kind === nodeKind.declaration ? [child.property] : [],
  );

/** Whether the class also has styles for some states or other elements, as an `@utility` may. */
const hasNestedRules = (node: AstNode) =>
  childrenOf(node).some(({ kind }) => kind === nodeKind.rule || kind === nodeKind["at-rule"]);

const hasModifier = (candidate: Candidate) =>
  candidate.important || ("modifier" in candidate && candidate.modifier !== null);

/** Tailwind lists its classes without the prefix that the stylesheet asks for. */
const withPrefix = ({ theme }: DesignSystem, name: string) =>
  theme.prefix === null ? name : `${theme.prefix}:${name}`;

const describeClass = (
  design: DesignSystem,
  listed: ReadonlySet<string>,
  className: string,
): ClassDescription | undefined => {
  for (const candidate of design.parseCandidate(className)) {
    const [compiled] = design.compileAstNodes(candidate);
    if (compiled) {
      return candidate.variants.length > 0
        ? undefined
        : {
            properties: declaredProperties(compiled.node),
            hasOtherRules: hasNestedRules(compiled.node),
            // Tailwind parses `w-1/2` with a modifier too, but it is a value of its own, and is in the list.
            isModified: !listed.has(className) && hasModifier(candidate),
            roots:
              candidate.kind === candidateKind.functional
                ? [withPrefix(design, candidate.root)]
                : [],
          };
    }
  }
  return undefined;
};

/**
 * Reads the classes from Tailwind 4 itself, with the theme of the given stylesheet. Tailwind marks
 * the function for it as unstable, so nothing outside this file may depend on its shape.
 *
 * @param css The stylesheet that imports Tailwind.
 * @param base The absolute path of the folder that the stylesheet's imports are relative to.
 */
export const loadTailwindV4Styles = async (css: string, base: string): Promise<ClassStyles> => {
  const design = await loadDesignSystem(css, { base });
  const classNames = design.getClassList().map(([name]) => withPrefix(design, name));
  const listed = new Set(classNames);
  return createClassStyles(classNames, (className) => describeClass(design, listed, className));
};
