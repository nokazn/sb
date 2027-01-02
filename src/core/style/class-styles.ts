import type { StyleProperty } from "./style-property.ts";

/** What a class does to the element it is on, in every state. */
export type ClassEffect = {
  /** The CSS properties that the class declares. */
  readonly properties: ReadonlySet<string>;
  /** The property that the class is for, when it can be swapped for another class of it. */
  readonly property: StyleProperty | undefined;
  /** Whether the class says more than a value, such as `!important` or an opacity. */
  readonly isModified: boolean;
};

/**
 * A way of styling elements with classes, such as Tailwind. The code that edits `className` knows
 * only this, so another class-based library needs one more implementation and nothing else.
 */
export type ClassStyles = {
  /** The classes that give the property one of the design tokens. */
  readonly classesOf: (property: StyleProperty) => ReadonlySet<string>;
  /** Whether the text, as `p-` in `p-${size}`, can be the start of a class for the property. */
  readonly canStartClassOf: (property: StyleProperty, text: string) => boolean;
  /** `undefined` for a class that is unknown, or that applies in some states only, as `hover:p-2`. */
  readonly effectOf: (className: string) => ClassEffect | undefined;
};
