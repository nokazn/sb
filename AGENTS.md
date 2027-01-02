# Conventions

Run `pnpm lint`, `pnpm type-check`, `pnpm test` and `pnpm static-check` before a change is done.

- Define the values of a union that code branches on as an `as const` object, derive the type from it, and use the object in comparisons, `switch` cases and results. Lint catches a comparison with a string literal, but not a `case` or a returned literal. The `type` of a parser's node is the one exception: the parser's own types already check it.
- Take facts about a library or a standard from its own API or types instead of copying them into a pattern or a table. When a table is unavoidable, have its names checked against a published type, as `src/core/style/style-property.ts` does with `csstype`.
- Keep what is specific to one styling method in its own file under `src/core/style/`. Other code uses `ClassStyles`.
