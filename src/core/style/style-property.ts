import type { PropertiesHyphen } from "csstype";

type CssProperty = keyof PropertiesHyphen;

/** The CSS properties that the editor can change. */
export const styleProperties = [
  "background-color",
  "color",
  "border-color",
  "padding",
  "padding-inline",
  "padding-block",
  "gap",
  "border-radius",
  "font-size",
] as const satisfies readonly CssProperty[];

export type StyleProperty = (typeof styleProperties)[number];

/** Shorthands and the longhands they set. The inline direction is taken to run from left to right. */
const longhands: ReadonlyMap<string, readonly CssProperty[]> = new Map(
  Object.entries({
    padding: ["padding-top", "padding-right", "padding-bottom", "padding-left"],
    "padding-inline": ["padding-right", "padding-left"],
    "padding-block": ["padding-top", "padding-bottom"],
    "padding-inline-start": ["padding-left"],
    "padding-inline-end": ["padding-right"],
    "padding-block-start": ["padding-top"],
    "padding-block-end": ["padding-bottom"],
    gap: ["row-gap", "column-gap"],
    "border-color": [
      "border-top-color",
      "border-right-color",
      "border-bottom-color",
      "border-left-color",
    ],
    "border-inline-color": ["border-right-color", "border-left-color"],
    "border-block-color": ["border-top-color", "border-bottom-color"],
    "border-inline-start-color": ["border-left-color"],
    "border-inline-end-color": ["border-right-color"],
    "border-block-start-color": ["border-top-color"],
    "border-block-end-color": ["border-bottom-color"],
    "border-radius": [
      "border-top-left-radius",
      "border-top-right-radius",
      "border-bottom-right-radius",
      "border-bottom-left-radius",
    ],
    "border-start-start-radius": ["border-top-left-radius"],
    "border-start-end-radius": ["border-top-right-radius"],
    "border-end-end-radius": ["border-bottom-right-radius"],
    "border-end-start-radius": ["border-bottom-left-radius"],
  } satisfies Partial<Record<CssProperty, readonly CssProperty[]>>),
);

const longhandsOf = (property: string): readonly string[] => longhands.get(property) ?? [property];

const areAllIn = (properties: Iterable<string>, others: Iterable<string>): boolean => {
  const set = new Set([...others].flatMap(longhandsOf));
  return [...properties].flatMap(longhandsOf).every((longhand) => set.has(longhand));
};

/** Whether the declared properties together set all that the property does, as `padding` does for `padding-inline`. */
export const isCoveredBy = (property: StyleProperty, declared: Iterable<string>): boolean =>
  areAllIn([property], declared);

/** The property that the declared ones set, no more and no less, as `padding-left` and `padding-right` set `padding-inline`. */
export const findStyleProperty = (declared: readonly string[]): StyleProperty | undefined =>
  styleProperties.find(
    (property) => isCoveredBy(property, declared) && areAllIn(declared, [property]),
  );

/** Whether another property that the editor changes sets this one too, as `padding` does for `padding-inline`. */
export const isPartOfAnother = (property: StyleProperty): boolean =>
  styleProperties.some((other) => other !== property && isCoveredBy(property, [other]));
