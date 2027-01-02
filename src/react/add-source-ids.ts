import { MagicString, type SourceMap } from "magic-string";

import { hashSource } from "../core/hash-source.ts";
import { formatSourceId, sourceIdAttribute } from "../core/source-id.ts";
import { attributeInsertionPoint, hostElements, parseJsx } from "./parse-jsx.ts";

/**
 * Gives every host element of a module its source id. Returns undefined when there is none to
 * give, or when the module does not parse, which leaves the error to the real compiler.
 */
export const addSourceIds = (
  path: string,
  source: string,
): { code: string; map: SourceMap } | undefined => {
  const program = parseJsx(path, source);
  const elements = program ? hostElements(program) : [];
  if (elements.length === 0) {
    return undefined;
  }
  const hash = hashSource(source);
  const edited = new MagicString(source);
  for (const element of elements) {
    const id = formatSourceId({ path, offset: element.start, hash });
    edited.appendLeft(
      attributeInsertionPoint(element),
      ` ${sourceIdAttribute}={${JSON.stringify(id)}}`,
    );
  }
  // Sources in a map are relative to the module's own folder, not to the project root.
  const map = edited.generateMap({
    source: path.slice(path.lastIndexOf("/") + 1),
    includeContent: true,
    hires: true,
  });
  return { code: edited.toString(), map };
};
