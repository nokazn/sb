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
};

const styleProperties = {
  background: { root: "bg", kind: "color", sharedRoot: true },
  textColor: { root: "text", kind: "color", sharedRoot: true },
  borderColor: { root: "border", kind: "color", sharedRoot: true },
  padding: { root: "p", kind: "spacing" },
  paddingX: { root: "px", kind: "spacing" },
  paddingY: { root: "py", kind: "spacing" },
  gap: { root: "gap", kind: "spacing" },
  radius: { root: "rounded", kind: "radius" },
  fontSize: { root: "text", kind: "fontSize", sharedRoot: true },
} as const satisfies Record<string, StylePropertySpec>;

export type StyleProperty = keyof typeof styleProperties;

const isStyleProperty = (name: string): name is StyleProperty =>
  Object.hasOwn(styleProperties, name);

const stylePropertyNames = Object.keys(styleProperties).filter(isStyleProperty);

const colorPattern =
  /^(?:color:.*|#[\da-f]{3,8}|(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|color|color-mix|light-dark)\(.*\)|transparent|currentcolor)$/iu;
const lengthPattern =
  /^(?:length:.*|0|-?(?:\d+\.?\d*|\.\d+)(?:[a-z]+|%)|(?:calc|clamp|min|max)\(.*\))$/iu;

const arbitraryValueFits = (value: string, { kind, sharedRoot = false }: StylePropertySpec) =>
  !sharedRoot || (kind === "color" ? colorPattern : lengthPattern).test(value);

/** Whether `suffix`, the class without its root, is a value of the property. */
const isValue = (suffix: string, spec: StylePropertySpec, tokens: TokenNames): boolean => {
  if (suffix === "") {
    return tokens[spec.kind].has("DEFAULT");
  }
  if (!suffix.startsWith("-")) {
    return false;
  }
  const value = suffix.slice(1);
  const arbitrary = /^\[(?<value>.+)\]$/u.exec(value)?.groups?.["value"];
  return arbitrary === undefined
    ? tokens[spec.kind].has(value)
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

/** The class that gives a property the value of a token. */
export const classNameOf = (property: StyleProperty, token: string): string => {
  const { root } = styleProperties[property];
  return token === "DEFAULT" ? root : `${root}-${token}`;
};
