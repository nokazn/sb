format:
  treefmt --fail-on-change

format-fix:
  treefmt

check:
  pnpm exec oxlint

check-fix:
  pnpm exec oxlint --fix

type-check:
  pnpm exec tsc

test:
  pnpm exec vitest run

unused:
  pnpm exec knip

duplicates:
  pnpm exec jscpd .

storybook:
  pnpm exec storybook dev -p 6006
