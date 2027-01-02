import { expect, test } from "vitest";

import { hashSource } from "../core/hash-source.ts";
import { parseSourceId } from "../core/source-id.ts";
import { addSourceIds } from "./add-source-ids.ts";

const path = "src/Example.tsx";

/** The code each id in the output points at, cut after the tag name. */
const taggedElements = (source: string): string[] => {
  const code = addSourceIds(path, source)?.code ?? "";
  return [...code.matchAll(/data-ve-id=\{"(?<id>[^"]+)"\}/gu)].map((match) => {
    const location = parseSourceId(match.groups?.["id"] ?? "");
    expect(location).toMatchObject({ path, hash: hashSource(source) });
    return /^<[\w-]+/u.exec(source.slice(location?.offset))?.[0] ?? "";
  });
};

test("host elements get an id that points at their opening tag", () => {
  expect(
    taggedElements(
      `const A = () => <main><Card><my-tag /></Card><Menu.Item /><>{<p>x</p>}</></main>;`,
    ),
  ).toEqual(["<main", "<my-tag", "<p"]);
});

test("ids stay right after text outside ASCII", () => {
  expect(taggedElements(`/* 余白 🎨 */ const A = () => <p>日本語<b>太字</b></p>;`)).toEqual([
    "<p",
    "<b",
  ]);
});

test("the id goes after every attribute, so a spread cannot replace it", () => {
  const source = `const A = (props) => <a href="#" {...props} / >;`;
  expect(addSourceIds(path, source)?.code).toMatch(/\{\.\.\.props\} data-ve-id=\{"[^"]+"\} \/ >/u);
});

test("the rest of the code is left as it is", () => {
  const source = `const A = () => (\n  <button\n    type="button" // note\n  >\n    a &amp; b\n  </button>\n);\n`;
  expect(addSourceIds(path, source)?.code.replace(/ data-ve-id=\{"[^"]+"\}/u, "")).toBe(source);
});

test("the source map names the file from its own folder and carries its text", () => {
  const source = `const A = () => <p />;`;
  expect(addSourceIds(path, source)?.map).toMatchObject({
    sources: ["Example.tsx"],
    sourcesContent: [source],
  });
});

test.each([`export const a = 1;`, `const A = () => <Card />;`, `const A = () => <p>;`])(
  "%s is not changed",
  (source) => {
    expect(addSourceIds(path, source)).toBeUndefined();
  },
);
