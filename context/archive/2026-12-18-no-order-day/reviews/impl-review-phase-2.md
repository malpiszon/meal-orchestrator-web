<!-- IMPL-REVIEW-REPORT -->

# Implementation Review: Mark a whole day or a single meal as not ordered

- **Plan**: context/changes/no-order-day/plan.md
- **Scope**: Phase 2 of 4
- **Reviewed phases**: 2
- **Date**: 2026-12-19
- **Verdict**: APPROVED
- **Findings**: 0 critical, 0 warnings, 3 observations

## Verdicts

| Dimension           | Verdict |
| ------------------- | ------- |
| Plan Adherence      | PASS    |
| Scope Discipline    | PASS    |
| Safety & Quality    | PASS    |
| Architecture        | PASS    |
| Pattern Consistency | PASS    |
| Success Criteria    | PASS    |

Evidence: commit f245137 matches every planned item, including the Phase 1 follow-up: `slots` is the number of slots applied in both directions, and a null `notOrdered` gets 400. `WeekPlan.astro` is outside the plan's file list but justified: it is the read-path wiring without which the "All rated" change never takes effect. Lint passes (0 errors), unit tests pass (448), and the build passes; all three were re-run for this review. The smoke passed against a preview on 4322 on the same tree, and the curl without a cookie returned 401 `unauthorized`, both run earlier in this session. The route mirrors `ratings.ts`, and `PlanMarkError` mirrors `RatingWriteError`. Ownership is enforced in the `security definer` SQL function, and no error path from the RPC is left unmapped.

## Findings

### F1 — No HTTP-level whole-day mark

- **Severity**: 💡 OBSERVATION
- **Impact**: 🏃 LOW — quick decision; fix is obvious and narrowly scoped
- **Dimension**: Success Criteria
- **Location**: scripts/smoke.mjs:1222
- **Detail**: Only single-meal marks succeed over HTTP. Requests without `mealType` appear only in the 401, 400 and `mark_locked` steps, so the route's `mealType ?? null` path and a `slots` value above 1 are covered by unit tests and pgTAP, not end to end. The plan didn't ask for this step.
- **Fix**: Add a smoke step that marks and then undoes a whole unrated current-week day, and checks that `slots` equals that day's meal count.
- **Decision**: FIXED — whole-day mark and undo on the current week's last day; smoke passes, and goes red when the expected slot count is off by one

### F2 — Phase 3 must wire the marks into the editor and label fully marked days

- **Severity**: 💡 OBSERVATION
- **Impact**: 🏃 LOW — quick decision; fix is obvious and narrowly scoped
- **Dimension**: Architecture
- **Location**: src/pages/dashboard.astro:76; src/components/plan/WeekPlan.astro:21
- **Detail**: The "Next week" editor still calls `groupPlanOptions` without marks, so a mark on an upcoming week is stored but not shown yet. On "This week", a day where every meal is marked now collapses under the "All rated" label. Both are expected until Phase 3, which plans to pass the marks to the editor and give a fully marked day a compact "Not ordered" card via `isDayNotOrdered`. Nothing in the app can create a mark before Phase 3.
- **Fix**: Phase 3 passes `upcomingPlan.plan_not_ordered_slots` to the editor's grouping, and checks `isDayNotOrdered` before the "All rated" collapse.
- **Decision**: FIXED — queued for Phase 3 in follow-ups/review-fixes.md

### F3 — Service test fixture builds a WeeklyPlan without marks

- **Severity**: 💡 OBSERVATION
- **Impact**: 🏃 LOW — quick decision; fix is obvious and narrowly scoped
- **Dimension**: Pattern Consistency
- **Location**: src/lib/services/plans.test.ts:21
- **Detail**: `week()` builds plan rows without `plan_not_ordered_slots`. Those tests check only which week is picked, so nothing reads the field today, but a later test that groups this fixture would get `undefined` marks.
- **Fix**: Add `plan_not_ordered_slots: []` to the `week()` fixture.
- **Decision**: FIXED — `plan_not_ordered_slots: []` added to `week()`
