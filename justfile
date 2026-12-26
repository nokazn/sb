format:
  treefmt --fail-on-change

format-fix:
  treefmt

check:
  pnpm exec oxlint

check-fix:
  pnpm exec oxlint --fix

typecheck:
  pnpm exec tsc
