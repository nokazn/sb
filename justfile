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

test-e2e:
  pnpm exec playwright test

static-check:
  pnpm static-check

storybook:
  pnpm exec storybook dev -p 6006
