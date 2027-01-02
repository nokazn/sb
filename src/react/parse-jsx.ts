import { type JSXOpeningElement, parseSync, type Program, Visitor } from "oxc-parser";

/** The syntax tree of a module, or undefined when it does not parse. Offsets count UTF-16 code units. */
export const parseJsx = (path: string, source: string): Program | undefined => {
  const { program, errors } = parseSync(path, source, { preserveParens: false });
  return errors.length === 0 ? program : undefined;
};

/** The opening tags of the elements that React hands to the DOM, such as `<button>`. */
export const hostElements = (program: Program): readonly JSXOpeningElement[] => {
  const elements: JSXOpeningElement[] = [];
  new Visitor({
    JSXOpeningElement: (element) => {
      if (element.name.type === "JSXIdentifier" && /^[a-z]/u.test(element.name.name)) {
        elements.push(element);
      }
    },
  }).visit(program);
  return elements;
};

/** Where a new attribute goes so that it wins over the ones already there, spreads included. */
export const attributeInsertionPoint = (element: JSXOpeningElement): number =>
  element.attributes.at(-1)?.end ?? element.typeArguments?.end ?? element.name.end;
