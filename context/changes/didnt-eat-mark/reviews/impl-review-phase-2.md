<!-- IMPL-REVIEW-REPORT -->

# Implementation Review: "Didn't eat" mark

- **Plan**: context/changes/didnt-eat-mark/plan.md
- **Scope**: Phase 2 of 4
- **Reviewed phases**: 2
- **Date**: 2026-12-22
- **Verdict**: APPROVED
- **Findings**: 0 critical, 0 warnings, 1 observation

## Verdicts

| Dimension           | Verdict |
| ------------------- | ------- |
| Plan Adherence      | PASS    |
| Scope Discipline    | PASS    |
| Safety & Quality    | PASS    |
| Architecture        | PASS    |
| Pattern Consistency | PASS    |
| Success Criteria    | PASS    |

Success criteria: 2.1 (0 type errors, 478 unit tests) passes. 2.3 passed in a scripted check against the dev server. 2.2 (smoke) waits for the PR's CI.

For Phase 3: `postRating` in `src/components/hooks/useMealRating.ts` treats a non-numeric `rating` in the response as a failure, so it must accept `"not_eaten"`. The `dayRatedOptionIds` change is first tested by Phase 3's e2e case "marking the not-eaten meal as not ordered shows no dialog".

## Findings

### F1 — The smoke's "Last rated" check can't fail on a broken mark

- **Severity**: 👁 OBSERVATION
- **Impact**: 🏃 LOW — quick decision; fix is obvious and narrowly scoped
- **Dimension**: Success Criteria
- **Location**: scripts/smoke.mjs, step "next week shows no rating or recency note on the meal not eaten"
- **Detail**: The rating is cleared before the meal is marked, so "Last rated" is absent whether or not the mark works, and the smoke never marks a rated meal. The "In your plan" half is a real check. The plan prescribed this placement, and pgTAP covers a mark replacing a rating (`supabase/tests/not_eaten_mark.test.sql`).
- **Fix**: Rate the meal again just before the marking step, so the mark has a rating to replace.
- **Decision**: FIXED (in the working tree after 3a7bf88; goes into the Phase 3 commit)
