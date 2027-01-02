/** Attribute that ties a DOM element to the code that wrote it. */
export const sourceIdAttribute = "data-ve-id";

export type SourceLocation = {
  /** Path from the project root, with `/` between its parts. */
  readonly path: string;
  /** Where the element's opening tag starts, in UTF-16 code units. */
  readonly offset: number;
  /** Hash of the source that `offset` points into. Another hash means the file changed since. */
  readonly hash: string;
};

export const formatSourceId = ({ path, offset, hash }: SourceLocation): string =>
  `${path}:${offset}:${hash}`;

const sourceIdPattern = /^(?<path>.+):(?<offset>\d+):(?<hash>[\da-f]+)$/u;

export const parseSourceId = (id: string): SourceLocation | undefined => {
  const groups = sourceIdPattern.exec(id)?.groups;
  const path = groups?.["path"];
  const hash = groups?.["hash"];
  return path === undefined || hash === undefined
    ? undefined
    : { path, offset: Number(groups?.["offset"]), hash };
};
