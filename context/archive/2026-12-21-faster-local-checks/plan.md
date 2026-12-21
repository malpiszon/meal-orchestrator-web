# Cut local check time

Issue: #255. Decision and measurements are in the issue body.

## Phase 1: Hooks (#256)

- `end-of-turn.sh`: no `astro check`; ESLint on changed files and the Vitest suite run in parallel. pgTAP unchanged.
- Stop hook status message and script comments state the measured time.
- lint-staged: `prettier --write` instead of `eslint --fix` on `*.{ts,tsx,astro}`.

## Phase 2: Docs and local phase checks (#257)

- `CLAUDE.md`: the local per-phase checks and the CI-only ones.
- `docs/testing.md`, README hook paragraph, `context/foundation/test-plan.md`: new gates and timings.

## Progress

### Phase 1: Hooks

- [x] 1.1 Hook tests pass, including a type error that no longer blocks (`npx vitest run scripts/__tests__/agent-hooks.test.ts`); the new case goes red on the old script — de2d9fd
- [x] 1.2 `npm test` passes; ESLint and Prettier pass on the changed files — de2d9fd

### Phase 2: Docs and local phase checks

- [x] 2.1 Prettier check passes on the changed docs
- [x] 2.2 `npx astro check` and `npm test` pass before push
