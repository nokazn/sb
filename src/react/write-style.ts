import {
  classNameOf,
  hasToken,
  modifiedStylePropertyOf,
  placeOf,
  type StyleProperty,
  stylePropertyOf,
  type TokenNames,
} from "../core/style.ts";
import { type ClassList, findClassNameAttribute, readClassLists } from "./class-lists.ts";
import { attributeInsertionPoint, hostElements, parseJsx } from "./parse-jsx.ts";

export type StyleEdit = {
  /** Where the element's opening tag starts in the source. */
  readonly offset: number;
  readonly property: StyleProperty;
  readonly token: string;
  /** The `start` of the class list to write to, to settle an `ambiguous` result. */
  readonly list?: number;
};

export type StyleWriteResult =
  | { readonly kind: "written"; readonly source: string }
  /** Several class lists set the property, or one does in some states only, as in a `cva()`. */
  | { readonly kind: "ambiguous"; readonly lists: readonly ClassList[] }
  | { readonly kind: "unsupported"; readonly reason: UnsupportedReason };

type UnsupportedReason =
  | "syntax-error"
  | "no-element"
  /** The token is not in the theme, or its name cannot stand in a string as it is. */
  | "unknown-token"
  /** `className` is missing, and a spread may bring one that a new attribute would replace. */
  | "class-name-from-spread"
  /** The property has `!` or a second value, as in `bg-primary/50`, which a token cannot replace. */
  | "modified-class"
  /** No string in `className` takes the class in every case. */
  | "computed-class-name";

type NewClass = { readonly property: StyleProperty; readonly className: string };

type ClassInList = { readonly start: number; readonly end: number; readonly name: string };

/** A class list and what it does to the property that is edited. */
type ListUse = {
  readonly list: ClassList;
  /** The classes that set the property and can be replaced. */
  readonly setting: readonly ClassInList[];
  /** Why a token written to this list would not show. */
  readonly obstacle: UnsupportedReason | undefined;
};

const unsupported = (reason: UnsupportedReason): StyleWriteResult => ({
  kind: "unsupported",
  reason,
});

/** The classes in the list. A `\` that continues a string on the next line is part of the space. */
const classesOf = (source: string, { start, end }: ClassList): readonly ClassInList[] =>
  [...source.slice(start, end).matchAll(/(?:(?!\\\r?\n)\S)+/gu)].map(({ 0: name, index }) => ({
    name,
    start: start + index,
    end: start + index + name.length,
  }));

const splice = (source: string, { start, end }: { start: number; end: number }, text: string) =>
  source.slice(0, start) + text + source.slice(end);

/** Puts the class in the place of the first one that set the property, and drops the others. */
const replaceClasses = (source: string, classes: readonly ClassInList[], className: string) => {
  const [first, ...others] = classes;
  if (!first) {
    return source;
  }
  const withoutOthers = others.toReversed().reduce((text, { start, end }) => {
    const space = /\s*$/u.exec(text.slice(0, start))?.[0].length ?? 0;
    return splice(text, { start: start - space, end }, "");
  }, source);
  return splice(withoutOthers, first, className);
};

const addClass = (source: string, list: ClassList, { property, className }: NewClass) => {
  const classes = classesOf(source, list);
  const [first] = classes;
  const last = classes.at(-1);
  if (!first || !last) {
    return splice(source, list, className);
  }
  return placeOf(property) === "first"
    ? splice(source, { start: first.start, end: first.start }, `${className} `)
    : splice(source, { start: last.end, end: last.end }, ` ${className}`);
};

/** The source with the class in the list, in place of the classes that set the property. */
const writeToList = (source: string, { list, setting }: ListUse, added: NewClass) => {
  const text = list.unquoted
    ? splice(source, list, `"${source.slice(list.start, list.end)}"`)
    : source;
  const shift = list.unquoted ? 1 : 0;
  const quoted = { ...list, start: list.start + shift, end: list.end + shift };
  const current = setting.map(({ name, start, end }) => ({
    name,
    start: start + shift,
    end: end + shift,
  }));
  return current.length > 0
    ? replaceClasses(text, current, added.className)
    : addClass(text, quoted, added);
};

/** Whether the class is one that the editor can write for the token and read back. */
const isWritable = (className: string, { property, token }: StyleEdit, tokens: TokenNames) =>
  hasToken(property, token, tokens) &&
  stylePropertyOf(className, tokens) === property &&
  !/["'`\\&$]/u.test(className);

const useOf = (
  source: string,
  { list, property }: { list: ClassList; property: StyleProperty },
  tokens: TokenNames,
): ListUse => {
  const classes = classesOf(source, list);
  const setting = classes.filter(({ name }) => stylePropertyOf(name, tokens) === property);
  if (classes.some(({ name }) => modifiedStylePropertyOf(name, tokens) === property)) {
    return { list, setting, obstacle: "modified-class" };
  }
  return {
    list,
    setting,
    obstacle: list.partial && setting.length > 0 ? "computed-class-name" : undefined,
  };
};

const isAlwaysOn = ({ list }: ListUse) => list.conditions.length === 0;

/** The list for a class that no list has yet. */
const listToAddTo = (uses: readonly ListUse[], property: StyleProperty): ListUse | undefined => {
  const open = uses.filter((use) => isAlwaysOn(use) && !use.list.partial);
  return placeOf(property) === "first" ? open[0] : open.at(-1);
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

const writeToClassName = (
  source: string,
  { uses, edit }: { uses: readonly ListUse[]; edit: StyleEdit },
  className: string,
): StyleWriteResult => {
  const candidates = candidatesOf(uses, edit);
  const [target, ...others] = candidates;
  if (!target) {
    return unsupported("computed-class-name");
  }
  const inForce = edit.list === undefined ? [] : [target];
  const obstacle = [...inForce, ...uses.filter(isAlwaysOn)].find((use) => use.obstacle)?.obstacle;
  if (obstacle) {
    return unsupported(obstacle);
  }
  if (edit.list === undefined && (others.length > 0 || !isAlwaysOn(target))) {
    return { kind: "ambiguous", lists: candidates.map(({ list }) => list) };
  }
  return {
    kind: "written",
    source: writeToList(source, target, { property: edit.property, className }),
  };
};

/**
 * Gives an element's style property the value of a token by changing one class in the source.
 * Everything else in the source stays as it is, character for character.
 */
export const writeStyle = (
  file: { readonly path: string; readonly source: string },
  edit: StyleEdit,
  tokens: TokenNames,
): StyleWriteResult => {
  const { source } = file;
  const className = classNameOf(edit.property, edit.token);
  if (!isWritable(className, edit, tokens)) {
    return unsupported("unknown-token");
  }
  const program = parseJsx(file.path, source);
  if (!program) {
    return unsupported("syntax-error");
  }
  const element = hostElements(program).find(({ start }) => start === edit.offset);
  if (!element) {
    return unsupported("no-element");
  }
  const attribute = findClassNameAttribute(element);
  if (!attribute) {
    const end = attributeInsertionPoint(element);
    return element.attributes.some(({ type }) => type === "JSXSpreadAttribute")
      ? unsupported("class-name-from-spread")
      : {
          kind: "written",
          source: splice(source, { start: end, end }, ` className="${className}"`),
        };
  }
  const uses = readClassLists(source, program, attribute).map((list) =>
    useOf(source, { list, property: edit.property }, tokens),
  );
  return writeToClassName(source, { uses, edit }, className);
};
