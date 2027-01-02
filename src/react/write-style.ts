import {
  classNameOf,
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
  /** Several class lists set the property, such as the variants of a `cva()`. */
  | { readonly kind: "ambiguous"; readonly lists: readonly ClassList[] }
  | { readonly kind: "unsupported"; readonly reason: UnsupportedReason };

type UnsupportedReason =
  | "syntax-error"
  | "no-element"
  /** The token is not in the theme, or its name cannot stand in a string as it is. */
  | "unknown-token"
  /** `className` is missing, and a spread may bring one that a new attribute would replace. */
  | "class-name-from-spread"
  /** No string in `className` takes the class in every case. */
  | "computed-class-name";

type ClassInList = { readonly start: number; readonly end: number; readonly name: string };

const unsupported = (reason: UnsupportedReason): StyleWriteResult => ({
  kind: "unsupported",
  reason,
});

const classesOf = (source: string, { start, end }: ClassList): readonly ClassInList[] =>
  [...source.slice(start, end).matchAll(/\S+/gu)].map(({ 0: name, index }) => ({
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

const appendClass = (source: string, list: ClassList, className: string) => {
  const last = classesOf(source, list).at(-1);
  return last
    ? splice(source, { start: last.end, end: last.end }, ` ${className}`)
    : splice(source, list, className);
};

/** The list to write to, or the lists to choose from. */
const chooseList = (
  lists: readonly ClassList[],
  setsProperty: (list: ClassList) => boolean,
  chosen: number | undefined,
): ClassList | readonly ClassList[] | undefined => {
  if (chosen !== undefined) {
    return lists.find(({ start }) => start === chosen);
  }
  const candidates = lists.filter(setsProperty);
  return candidates.length > 1
    ? candidates
    : (candidates[0] ?? lists.find(({ conditions }) => conditions.length === 0));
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
  if (stylePropertyOf(className, tokens) !== edit.property || /["'`\\&$]/u.test(className)) {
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
  const settingClasses = (list: ClassList) =>
    classesOf(source, list).filter(({ name }) => stylePropertyOf(name, tokens) === edit.property);
  const list = chooseList(
    readClassLists(source, program, attribute),
    (candidate) => settingClasses(candidate).length > 0,
    edit.list,
  );
  if (!list) {
    return unsupported("computed-class-name");
  }
  if (!("start" in list)) {
    return { kind: "ambiguous", lists: list };
  }
  const current = settingClasses(list);
  return {
    kind: "written",
    source:
      current.length > 0
        ? replaceClasses(source, current, className)
        : appendClass(source, list, className),
  };
};
