/**
 * The style properties the editor can change through Tailwind classes. One registry drives both
 * reading a class and writing one, so a class the editor writes reads back as the same property.
 */

type TokenKind = "color" | "spacing" | "radius" | "fontSize";

/** Names of the theme's tokens, such as `red-500` in `bg-red-500`. `DEFAULT` is the bare root, as in `rounded`. */
export type TokenNames = Readonly<Record<TokenKind, ReadonlySet<string>>>;

type StylePropertySpec = {
  readonly root: string;
  readonly kind: TokenKind;
  /** Other utilities use the root too, so an arbitrary value counts only when it reads as the kind's type. */
  readonly sharedRoot?: boolean;
  /** The broader property that this one is part of, as `px` is of `p`. */
  readonly partOf?: "padding";
};

const styleProperties = {
  background: { root: "bg", kind: "color", sharedRoot: true },
  textColor: { root: "text", kind: "color", sharedRoot: true },
  borderColor: { root: "border", kind: "color", sharedRoot: true },
  padding: { root: "p", kind: "spacing" },
  paddingX: { root: "px", kind: "spacing", partOf: "padding" },
  paddingY: { root: "py", kind: "spacing", partOf: "padding" },
  gap: { root: "gap", kind: "spacing" },
  radius: { root: "rounded", kind: "radius" },
  fontSize: { root: "text", kind: "fontSize", sharedRoot: true },
} as const satisfies Record<string, StylePropertySpec>;

export type StyleProperty = keyof typeof styleProperties;

const isStyleProperty = (name: string): name is StyleProperty =>
  Object.hasOwn(styleProperties, name);

const stylePropertyNames = Object.keys(styleProperties).filter(isStyleProperty);

/** Values that Tailwind has without a token in the theme. They are read, but never written. */
const keywords: Readonly<Record<TokenKind, ReadonlySet<string>>> = {
  color: new Set(["current", "inherit", "transparent"]),
  spacing: new Set(),
  radius: new Set(["full", "none"]),
  fontSize: new Set(),
};

/**
 * A bare `var()` counts as a color, because that is how Tailwind reads it after a shared root. So
 * does a word such as `red`, unless it is a position, a size or a width.
 */
const colorPattern =
  /^(?:color:.*|(?!(?:auto|bottom|center|contain|cover|large|larger|left|medium|right|small|smaller|thick|thin|top)$)[a-z]+|var\(.*\)|#[\da-f]{3,8}|(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|color|color-mix|light-dark)\(.*\))$/iu;
const lengthPattern =
  /^(?:length:.*|0|-?(?:\d+\.?\d*|\.\d+)(?:[a-z]+|%)|(?:calc|clamp|min|max)\(.*\))$/iu;

const arbitraryValueFits = (value: string, { kind, sharedRoot = false }: StylePropertySpec) =>
  !sharedRoot || (kind === "color" ? colorPattern : lengthPattern).test(value);

/** The value in `[13px]`, or in `(--x)` and `(color:--x)`, which are short for a `var()`. */
const arbitraryValueOf = (value: string): string | undefined => {
  const groups = /^(?:\[(?<value>.+)\]|\((?<hint>[a-z-]+:)?(?<variable>--.+)\))$/u.exec(
    value,
  )?.groups;
  const variable = groups?.["variable"];
  return variable === undefined ? groups?.["value"] : `${groups?.["hint"] ?? ""}var(${variable})`;
};

/** Whether `suffix`, the class without its root, is a value of the property. */
const isValue = (suffix: string, spec: StylePropertySpec, tokens: TokenNames): boolean => {
  if (suffix === "") {
    return tokens[spec.kind].has("DEFAULT");
  }
  if (!suffix.startsWith("-")) {
    return false;
  }
  const value = suffix.slice(1);
  const arbitrary = arbitraryValueOf(value);
  return arbitrary === undefined
    ? tokens[spec.kind].has(value) || keywords[spec.kind].has(value)
    : arbitraryValueFits(arbitrary, spec);
};

/**
 * The property a class sets in every state. A class with a variant such as `hover:`, with `!`, or
 * outside the registry has none.
 */
export const stylePropertyOf = (className: string, tokens: TokenNames): StyleProperty | undefined =>
  stylePropertyNames.find((property) => {
    const spec = styleProperties[property];
    return (
      className.startsWith(spec.root) && isValue(className.slice(spec.root.length), spec, tokens)
    );
  });

/** Spacing that Tailwind computes from `--spacing`, so it works without a token of its own. */
const computedSpacingPattern = /^(?:\d+(?:\.\d+)?|px)$/u;

/** The property that a class sets to a spacing outside the tokens, as `p-5` may. */
export const unlistedStylePropertyOf = (
  className: string,
  tokens: TokenNames,
): StyleProperty | undefined =>
  stylePropertyNames.find((property) => {
    const { root, kind } = styleProperties[property];
    const value = className.slice(root.length + 1);
    return (
      kind === "spacing" &&
      className.startsWith(`${root}-`) &&
      computedSpacingPattern.test(value) &&
      !tokens.spacing.has(value)
    );
  });

/** Whether `start`, the written part of a class such as `p-${size}`, can become a class of the property. */
export const canStartClassOf = (property: StyleProperty, start: string): boolean =>
  start.startsWith(`${styleProperties[property].root}-`);

/**
 * The property that a class sets together with something a token alone cannot say: `!` as in
 * `!p-2`, or a second value as in `bg-primary/50` and `text-sm/6`.
 */
export const modifiedStylePropertyOf = (
  className: string,
  tokens: TokenNames,
): StyleProperty | undefined => {
  const plain = className
    .replace(/^!|!$/u, "")
    .replace(/\/(?:[\w.%-]+|\[[^\]]+\]|\([^)]+\))$/u, "");
  return plain === className
    ? undefined
    : (stylePropertyOf(plain, tokens) ?? unlistedStylePropertyOf(plain, tokens));
};

/** The sides that together make up a property, as roots of the classes that set them. */
const sidesOf: Partial<Record<StyleProperty, readonly (readonly string[])[]>> = {
  paddingX: [
    ["pl", "pr"],
    ["ps", "pe"],
  ],
  paddingY: [["pt", "pb"]],
};

const areSidesSet = (property: StyleProperty, classNames: readonly string[]): boolean =>
  (sidesOf[property] ?? []).some((sides) =>
    sides.every((side) => classNames.some((name) => name.startsWith(`${side}-`))),
  );

/** Whether narrower classes together set all that the property does, as `px-3 py-2` do for `p`. */
export const isSetInParts = (
  property: StyleProperty,
  classNames: readonly string[],
  tokens: TokenNames,
): boolean => {
  const isSet = (part: StyleProperty) =>
    areSidesSet(part, classNames) ||
    classNames.some(
      (name) => (stylePropertyOf(name, tokens) ?? unlistedStylePropertyOf(name, tokens)) === part,
    );
  const parts = stylePropertyNames.filter((name) => broaderPropertyOf(name) === property);
  return parts.length > 0 ? parts.every(isSet) : areSidesSet(property, classNames);
};

/** The property that sets this one too, as `p` sets what `px` does. */
export const broaderPropertyOf = (property: StyleProperty): StyleProperty | undefined => {
  const { partOf }: StylePropertySpec = styleProperties[property];
  return partOf;
};

/**
 * Where a new class goes among the others. `tailwind-merge` drops a class when a broader one
 * follows it, so a broad class such as `p-4` goes first and a narrow one such as `px-4` last.
 */
export const placeOf = (property: StyleProperty): "first" | "last" =>
  broaderPropertyOf(property) ? "last" : "first";

/** Whether the theme has the token for the property. */
export const hasToken = (property: StyleProperty, token: string, tokens: TokenNames): boolean =>
  tokens[styleProperties[property].kind].has(token);

/** The class that gives a property the value of a token. */
export const classNameOf = (property: StyleProperty, token: string): string => {
  const { root } = styleProperties[property];
  return token === "DEFAULT" ? root : `${root}-${token}`;
};
