import { MagicString } from "magic-string";

import type { ClassEffect, ClassStyles } from "../core/style/class-styles.ts";
import { isCoveredBy, isPartOfAnother, type StyleProperty } from "../core/style/style-property.ts";
import { type ClassList, findClassNameAttribute, readClassLists } from "./class-lists.ts";
import { attributeInsertionPoint, hostElements, parseJsx } from "./parse-jsx.ts";

export type StyleEdit = {
  /** Where the element's opening tag starts in the source. */
  readonly offset: number;
  readonly property: StyleProperty;
  /** One of the classes that the styles have for the property. */
  readonly className: string;
  /** The `start` of the class list to write to, to settle an `ambiguous` result. */
  readonly list?: number;
};

export const styleWriteKind = {
  written: "written",
  /**
   * Several class lists set the property, or one does in some states only, as in a `cva()`. A
   * single list that is always on means that other classes hide the property in some states.
   */
  ambiguous: "ambiguous",
  unsupported: "unsupported",
} as const;

export const unsupportedReason = {
  syntaxError: "syntax-error",
  noElement: "no-element",
  /** The class is not one of the property's, or its name cannot stand in a string as it is. */
  unknownClass: "unknown-class",
  /** `className` is missing, and a spread may bring one that a new attribute would replace. */
  classNameFromSpread: "class-name-from-spread",
  /** The property has `!` or a second value, as in `bg-primary/50`, which a token cannot replace. */
  modifiedClass: "modified-class",
  /** Other classes set all of the property after it, as `p-4` does for `px` and `px-3 py-2` for `p`. */
  coveredClass: "covered-class",
  /** No string in `className` takes the class in every case. */
  computedClassName: "computed-class-name",
} as const;

type UnsupportedReason = (typeof unsupportedReason)[keyof typeof unsupportedReason];

export type StyleWriteResult =
  | { readonly kind: typeof styleWriteKind.written; readonly source: string }
  | { readonly kind: typeof styleWriteKind.ambiguous; readonly lists: readonly ClassList[] }
  | { readonly kind: typeof styleWriteKind.unsupported; readonly reason: UnsupportedReason };

type ClassInList = {
  readonly start: number;
  readonly end: number;
  readonly name: string;
  readonly effect: ClassEffect | undefined;
};

/** A class list and what it does to the property that is edited. */
type ListUse = {
  readonly list: ClassList;
  readonly classes: readonly ClassInList[];
  /** The classes that set the property and can be replaced. */
  readonly setting: readonly ClassInList[];
  /** The last class that sets more than the property, as `p-4` does for `padding-inline`. */
  readonly broader: ClassInList | undefined;
  /** Why a class written to this list would not show. */
  readonly obstacle: UnsupportedReason | undefined;
};

const coverage = { always: "always", sometimes: "sometimes", never: "never" } as const;

const unsupported = (reason: UnsupportedReason): StyleWriteResult => ({
  kind: styleWriteKind.unsupported,
  reason,
});

const written = (source: MagicString): StyleWriteResult => ({
  kind: styleWriteKind.written,
  source: source.toString(),
});

/** The classes in the list. A `\` that continues a string on the next line is part of the space. */
const classesIn = (
  source: string,
  { start, end }: ClassList,
  styles: ClassStyles,
): readonly ClassInList[] =>
  [...source.slice(start, end).matchAll(/(?:(?!\\\r?\n)\S)+/gu)].map(({ 0: name, index }) => ({
    name,
    start: start + index,
    end: start + index + name.length,
    effect: styles.effectOf(name),
  }));

const covers = ({ effect }: ClassInList, property: StyleProperty) =>
  effect !== undefined && isCoveredBy(property, effect.properties);

/** The start of a class that a value completes, as `p-` in `p-${size}`, at the end of the list. */
const unfinishedClass = (
  source: string,
  { partial, end }: ClassList,
  classes: readonly ClassInList[],
): string | undefined => {
  const last = classes.at(-1);
  return partial && last?.end === end && source.startsWith("${", end) ? last.name : undefined;
};

const useOf = (
  source: string,
  { list, property }: { list: ClassList; property: StyleProperty },
  styles: ClassStyles,
): ListUse => {
  const classes = classesIn(source, list, styles);
  const isSetting = ({ effect }: ClassInList) =>
    effect?.property === property && !effect.isModified;
  const setting = classes.filter(isSetting);
  const broader = classes.findLast((name) => covers(name, property) && !isSetting(name));
  const use = { list, classes, setting, broader };
  if (classes.some((name) => name.effect?.isModified && covers(name, property))) {
    return { ...use, obstacle: unsupportedReason.modifiedClass };
  }
  const unfinished = unfinishedClass(source, list, classes);
  const isComputed =
    (list.partial && setting.length > 0) ||
    (unfinished !== undefined && styles.canStartClassOf(property, unfinished));
  return { ...use, obstacle: isComputed ? unsupportedReason.computedClassName : undefined };
};

const isAlwaysOn = ({ list }: ListUse) => list.conditions.length === 0;

/**
 * The list for a class that no list has yet. `tailwind-merge` drops a class when a broader one
 * follows it, and some parts of `className` cannot be read, so a narrow class goes to the last list.
 */
const listToAddTo = (uses: readonly ListUse[], property: StyleProperty): ListUse | undefined => {
  const open = uses.filter((use) => isAlwaysOn(use) && !use.list.partial);
  return isPartOfAnother(property) || uses.some(({ broader }) => broader) ? open.at(-1) : open[0];
};

/** The lists the class can go to. More than one, or one that is not always on, needs a choice. */
const candidatesOf = (
  uses: readonly ListUse[],
  { property, list: chosen }: StyleEdit,
): readonly ListUse[] => {
  if (chosen !== undefined) {
    return uses.filter(({ list }) => list.start === chosen && !list.partial).slice(0, 1);
  }
  const setting = uses.filter((use) => use.setting.length > 0 || use.obstacle);
  const added = setting.some(isAlwaysOn) ? undefined : listToAddTo(uses, property);
  const candidates = added ? [...setting, added] : setting;
  // A `cva()` that is called twice gives the same list twice.
  return [...new Map(candidates.map((use) => [use.list.start, use])).values()];
};

/** In which states the classes after the new one leave nothing of it to see. */
const coverageOf = (
  uses: readonly ListUse[],
  target: ListUse,
  property: StyleProperty,
): keyof typeof coverage => {
  const isHiddenBy = (classes: readonly ClassInList[]) =>
    isCoveredBy(
      property,
      classes.flatMap(({ effect }) => [...(effect?.properties ?? [])]),
    );
  const [replaced] = target.setting;
  // In its own list, the class is written after the broader ones, but not after the narrower ones.
  const narrowerInList = target.classes.filter(
    (name) => (!replaced || name.start > replaced.start) && !covers(name, property),
  );
  const later = uses.slice(uses.indexOf(target) + 1);
  const laterAlwaysOn = later.flatMap((use) => (isAlwaysOn(use) ? use.classes : []));
  if (isHiddenBy([...narrowerInList, ...laterAlwaysOn])) {
    return coverage.always;
  }
  return later.some((use) => !isAlwaysOn(use) && isHiddenBy(use.classes))
    ? coverage.sometimes
    : coverage.never;
};

/** Takes classes out of a list, each with the space that kept it apart from the one before or after. */
const removeClasses = (
  source: MagicString,
  { list, classes }: ListUse,
  removed: readonly ClassInList[],
) => {
  const firstKept = classes.find((name) => !removed.includes(name));
  for (const name of removed) {
    const index = classes.indexOf(name);
    if (firstKept && name.start < firstKept.start) {
      source.remove(name.start, classes[index + 1]?.start ?? list.end);
    } else {
      source.remove(classes[index - 1]?.end ?? list.start, name.end);
    }
  }
};

/** Puts the class into the list, in place of the classes that set the property. */
const writeToList = (source: MagicString, use: ListUse, className: string) => {
  const { list, classes, setting, broader } = use;
  const [replaced, ...repeated] = setting;
  const [first] = classes;
  if (broader && (!replaced || broader.start > replaced.start)) {
    removeClasses(source, use, setting);
    source.appendLeft(broader.end, ` ${className}`);
  } else if (replaced) {
    removeClasses(source, use, repeated);
    source.update(replaced.start, replaced.end, className);
  } else {
    source.appendRight(first?.start ?? list.start, first ? `${className} ` : className);
  }
  if (list.unquoted) {
    source.prependRight(list.start, '"').appendLeft(list.end, '"');
  }
};

/** What keeps an edit from showing: in the lists that are always on, and in the chosen one. */
const obstacleTo = (uses: readonly ListUse[], chosen: ListUse | undefined) =>
  [...(chosen ? [chosen] : []), ...uses.filter(isAlwaysOn)].find((use) => use.obstacle)?.obstacle;

const writeToClassName = (
  source: string,
  uses: readonly ListUse[],
  edit: StyleEdit,
): StyleWriteResult => {
  const candidates = candidatesOf(uses, edit);
  const [target, ...others] = candidates;
  if (!target) {
    return unsupported(unsupportedReason.computedClassName);
  }
  const isChosen = edit.list !== undefined;
  const obstacle = obstacleTo(uses, isChosen ? target : undefined);
  if (obstacle) {
    return unsupported(obstacle);
  }
  const ambiguous = {
    kind: styleWriteKind.ambiguous,
    lists: candidates.map(({ list }) => list),
  };
  if (!isChosen && (others.length > 0 || !isAlwaysOn(target))) {
    return ambiguous;
  }
  const hidden = coverageOf(uses, target, edit.property);
  if (hidden === coverage.always) {
    return unsupported(unsupportedReason.coveredClass);
  }
  if (hidden === coverage.sometimes && !isChosen) {
    return ambiguous;
  }
  const edited = new MagicString(source);
  writeToList(edited, target, edit.className);
  return written(edited);
};

/** Whether the class is one of the property's, and can stand between any quotes as it is. */
const isWritable = ({ property, className }: StyleEdit, styles: ClassStyles) =>
  styles.classesOf(property).has(className) && !/["'`\\&$]/u.test(className);

/**
 * Gives an element's style property another value by changing one class in the source. Everything
 * else in the source stays as it is, character for character.
 */
export const writeStyle = (
  { path, source }: { readonly path: string; readonly source: string },
  edit: StyleEdit,
  styles: ClassStyles,
): StyleWriteResult => {
  if (!isWritable(edit, styles)) {
    return unsupported(unsupportedReason.unknownClass);
  }
  const program = parseJsx(path, source);
  if (!program) {
    return unsupported(unsupportedReason.syntaxError);
  }
  const element = hostElements(program).find(({ start }) => start === edit.offset);
  if (!element) {
    return unsupported(unsupportedReason.noElement);
  }
  const attribute = findClassNameAttribute(element);
  if (attribute) {
    const uses = readClassLists(source, program, attribute).map((list) =>
      useOf(source, { list, property: edit.property }, styles),
    );
    return writeToClassName(source, uses, edit);
  }
  return element.attributes.some(({ type }) => type === "JSXSpreadAttribute")
    ? unsupported(unsupportedReason.classNameFromSpread)
    : written(
        new MagicString(source).appendLeft(
          attributeInsertionPoint(element),
          ` className="${edit.className}"`,
        ),
      );
};
