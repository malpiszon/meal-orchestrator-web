<!-- IMPL-REVIEW-REPORT -->

# Implementation Review: Never-saved started plans show unknown meals

- **Plan**: context/changes/unknown-unsaved-plans/plan.md
- **Scope**: Phase 3 of 4
- **Reviewed phases**: 3
- **Date**: 2026-12-21
- **Verdict**: APPROVED
- **Findings**: 0 critical, 2 warnings, 0 observations

## Verdicts

| Dimension           | Verdict |
| ------------------- | ------- |
| Plan Adherence      | PASS    |
| Scope Discipline    | PASS    |
| Safety & Quality    | PASS    |
| Architecture        | PASS    |
| Pattern Consistency | WARNING |
| Success Criteria    | WARNING |

Success Criteria is WARNING only because 3.2 (smoke and e2e in CI) is pending until the PR runs; 3.1 passed (`npx astro check` 0 errors, `npm test` 466/466).

## Findings

### F1 — docs/testing.md not updated and not in Phase 4

- **Severity**: ⚠️ WARNING
- **Impact**: 🏃 LOW — quick decision; fix is obvious and narrowly scoped
- **Dimension**: Success Criteria
- **Location**: docs/testing.md:107-109, :128
- **Detail**: The e2e list doesn't name `unknown-week.spec.ts`; the critical-journey, rated-days and not-ordered entries don't say this week is saved through the service role; the env note says the helpers only reset passwords and create accounts; the smoke section doesn't mention the unknown-week checks and the service-role save. Phase 4 lists only `docs/api.md`, the PRD and the walkthrough, so the plan would miss it, against the "docs change in the same PR" rule.
- **Fix**: Add `docs/testing.md` to Phase 4's scope (as an implementation-time addition) and update those entries there.
- **Decision**: FIXED — docs/testing.md added to Phase 4 as Changes Required #3

### F2 — e2e helpers copied into a fourth spec

- **Severity**: ⚠️ WARNING
- **Impact**: 🏃 LOW — quick decision; fix is obvious and narrowly scoped
- **Dimension**: Pattern Consistency
- **Location**: tests/e2e/unknown-week.spec.ts:20-63
- **Detail**: `dayCard`, `mealSlot`, `waitForHydration`, `andReload` are verbatim copies of not-ordered.spec.ts:19-71, `pick` inlines its `openMenu` + `menuButton`, and `ratingGroups` restates rated-days.spec.ts:26. Per-spec copies are the existing style (`dayCard`/`waitForHydration` were already in three specs), but this raises it to 3-4 copies.
- **Fix**: Accept for this change and keep the existing per-spec style; extracting a `tests/e2e/support/dashboard.ts` is a separate refactor across all specs.
- **Decision**: ACCEPTED — per-spec helpers are the existing e2e style; a shared support module is a separate refactor
