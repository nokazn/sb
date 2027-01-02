import type { ClassStyles } from "../class-styles.ts";
import { findStyleProperty, styleProperties, type StyleProperty } from "../style-property.ts";

/** What a version of Tailwind says about a class that applies in every state. */
export type ClassDescription = {
  /** The properties and variables set on the element itself. */
  readonly properties: readonly string[];
  /** Whether the class also has styles for some states or other elements. */
  readonly hasOtherRules: boolean;
  /** Whether the class has `!`, or a second value after `/`. */
  readonly isModified: boolean;
  /** What the class may start with before its value, as `p` in `p-4`. */
  readonly roots: readonly string[];
};

/** Properties that Tailwind sets along with another one, as `text-sm` sets a line height. */
const companions: Partial<Record<StyleProperty, ReadonlySet<string>>> = {
  "font-size": new Set(["line-height", "letter-spacing", "font-weight"]),
};

const withoutCompanions = (properties: readonly string[]): readonly string[] => {
  const main = styleProperties.find((name) => companions[name] && properties.includes(name));
  return main ? properties.filter((name) => !companions[main]?.has(name)) : properties;
};

const isTailwindVariable = (property: string) => property.startsWith("--tw-");

const propertyOf = ({ properties, hasOtherRules }: ClassDescription): StyleProperty | undefined =>
  hasOtherRules
    ? undefined
    : findStyleProperty(
        withoutCompanions(properties).filter((property) => !isTailwindVariable(property)),
      );

/** Builds on what one version of Tailwind knows: its list of classes, and what each of them does. */
export const createClassStyles = (
  classNames: readonly string[],
  describe: (className: string) => ClassDescription | undefined,
): ClassStyles => {
  const listed = classNames.flatMap((name) => {
    const description = describe(name);
    const property = description && propertyOf(description);
    return property ? [{ name, property, roots: description.roots }] : [];
  });
  const byProperty = new Map(
    styleProperties.map((property) => {
      const own = listed.filter((entry) => entry.property === property);
      return [
        property,
        {
          classes: new Set(own.map(({ name }) => name)),
          roots: new Set(own.flatMap(({ roots }) => roots)),
        },
      ];
    }),
  );
  return {
    classesOf: (property) => byProperty.get(property)?.classes ?? new Set(),
    canStartClassOf: (property, text) =>
      [...(byProperty.get(property)?.roots ?? [])].some((root) => text.startsWith(`${root}-`)),
    effectOf: (className) => {
      const description = describe(className);
      return (
        description && {
          properties: new Set(description.properties),
          property: propertyOf(description),
          isModified: description.isModified,
        }
      );
    },
  };
};
