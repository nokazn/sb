import { expect, test } from "vitest";

import { formatSourceId, parseSourceId } from "./source-id.ts";

test("an id reads back as the location it was made from", () => {
  const location = { path: "src/a:b/Button.tsx", offset: 120, hash: "0a1b2c3d" };
  expect(parseSourceId(formatSourceId(location))).toEqual(location);
});

test.each(["", "Button.tsx", "Button.tsx:12", "Button.tsx:x:0a1b2c3d"])(
  "%j is not an id",
  (text) => {
    expect(parseSourceId(text)).toBeUndefined();
  },
);
